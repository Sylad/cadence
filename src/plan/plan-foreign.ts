import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Document, isMap, isSeq, parseDocument, type YAMLMap, type YAMLSeq } from 'yaml';
import type { Day } from '../dates.js';
import { DOCS_OK_FILE, readDocsOkFile } from '../docsync/docs-ok-file.js';
import { writeUnlessDry } from './plan-dry.js';
import { DOTTED, escapeRe, type Ref } from './plan-ids.js';
import { normalizeLot } from './plan-read.js';
import { RafError, type Field, type Lot, type PlanFormat, type PlanReader } from './plan-types.js';

/** Une entrée lue : le lot, son parent (clé mappée `parent`) et, par champ de raf, la clé du fichier qui l'a fournie (la première présente et non nulle). */
interface ForeignEntry {
  lot: Lot;
  parent: string | undefined;
  used: Partial<Record<Field, string>>;
}

/**
 * Livré hors de `cadence deliver` : l'état du plan, lu avant sa traduction en `done`, est un de `deliveredStatuses` ; le jour est celui de la
 * clôture, le sha n'est pas connu.
 */
const deliveredBy = (lot: Lot, theirs: unknown, format: PlanFormat): Pick<Lot, 'delivered'> =>
  lot.finished !== undefined && theirs != null && format.deliveredStatuses?.includes(String(theirs)) ? { delivered: { date: lot.finished, sha: '' } } : {};

/** L933 : l'état d'origine que `plan.statuses` traduit, gardé à côté du statut (`cadence suivant` ne reprend que l'état « en cours ») ; rien sans traduction. L1329 : et s'il est déclaré intégré. */
const foreignStateOf = (theirs: unknown, format: PlanFormat): Pick<Lot, 'foreignState' | 'integrated'> =>
  theirs != null && Object.hasOwn(format.statuses, String(theirs))
    ? { foreignState: String(theirs), ...(format.integratedStatuses?.includes(String(theirs)) ? { integrated: true } : {}) } : {};

/** Lit une entrée écrite dans un autre format ; `i` n'est que son rang, pour les messages. */
export function readForeignEntry(r: Record<string, unknown>, i: number, format: PlanFormat): ForeignEntry {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw new RafError(`entrée n° ${i + 1} du plan : un objet est attendu`);
  const used: Partial<Record<Field, string>> = {};
  const pick = (field: Field): unknown => {
    for (const key of format.fields[field] ?? [field]) {
      if (r[key] != null) {
        used[field] = key;
        return r[key];
      }
    }
    return undefined;
  };
  // Un horodatage vaut pour son jour.
  const day = (field: Field): unknown => {
    const v = pick(field);
    return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? v.slice(0, 10) : v;
  };
  const id = pick('id');
  if ((typeof id !== 'string' && typeof id !== 'number') || String(id).trim() === '') {
    throw new RafError(`entrée n° ${i + 1} du plan : identifiant absent`);
  }
  const problems: string[] = [];
  const theirs = pick('status');
  const mapped = Object.keys(format.statuses).length > 0;
  if (mapped && theirs != null && !Object.hasOwn(format.statuses, String(theirs))) {
    problems.push(`état « ${String(theirs)} » sans correspondance (cadence.yaml : plan.statuses)`);
  }
  const effort = pick('estimate');
  if (typeof effort === 'string' && !(effort in format.estimates)) {
    problems.push(`effort « ${effort} » sans correspondance (cadence.yaml : plan.estimates)`);
  }
  const notes = pick('notes');
  const lot = normalizeLot(
    {
      id,
      title: pick('title'),
      status: mapped ? (Object.hasOwn(format.statuses, String(theirs)) ? format.statuses[String(theirs)] : undefined) : theirs,
      estimate: typeof effort === 'string' ? format.estimates[effort] : effort,
      quickwin: pick('quickwin'),
      visible: pick('visible'),
      screen: pick('screen'),
      // Le `spec:` d'un plan tenu par un autre outil n'est à nous que s'il est mappé, et seul `true` compte : ailleurs c'est souvent un chemin de document.
      spec: format.fields.spec && pick('spec') === true ? true : undefined,
      public: pick('public'),
      every: pick('every'),
      last: day('last'),
      after: pick('after'),
      created: day('created'),
      started: day('started'),
      finished: day('finished'),
      notes: typeof notes === 'string' ? [{ text: notes }] : notes,
      repos: pick('repos'),
      gate: pick('gate'),
      goal: pick('goal'),
      cas: pick('cas'),
    },
    problems,
  );
  const parent = pick('parent');
  Object.assign(lot, deliveredBy(lot, theirs, format), foreignStateOf(theirs, format));
  return { lot, parent: parent == null ? undefined : String(parent), used };
}

/** L'entrée `lot` repliée en sous-tâche de `into` ; L1329 : avec son état intégré, et le fait d'être close après son lot. */
const sousTacheDe = (lot: Lot, into: Lot): Lot['tasks'][number] => ({
  id: lot.id.slice(into.id.length + 1),
  title: lot.title,
  status: lot.status,
  ...(lot.integrated ? { integratedState: lot.foreignState! } : {}),
  ...(lot.finished && into.finished && lot.finished > into.finished ? { closedAfterLot: true } : {}),
});

/** Lit une liste écrite dans un autre format : champs traduits, entrées à parent repliées en sous-tâches. */
function foreignLots(raw: Record<string, unknown>[], format: PlanFormat): Lot[] {
  const entries = raw.map((r, i) => readForeignEntry(r, i, format));
  const top = new Map(entries.filter((e) => !e.parent).map((e) => [e.lot.id, e.lot]));
  const lots: Lot[] = [];
  for (const { lot, parent } of entries) {
    const into = parent ? top.get(parent) : undefined;
    if (into && lot.id.startsWith(`${into.id}/`)) {
      into.tasks.push(sousTacheDe(lot, into));
      into.problems.push(...lot.problems.map((p) => `${lot.id} : ${p}`));
    } else {
      lots.push(parent ? { ...lot, parent } : lot);
    }
  }
  return lots;
}

/**
 * Un plan tenu par un autre outil, lu sans le migrer : sa lecture et le motif de ses références sont calculés une fois — le plan
 * ne change pas sous raf, qui ne l'écrit jamais. Seul l'acquittement docs-ok s'écrit, dans un fichier de cadence.
 */
export class ForeignPlan implements PlanReader {
  readonly readonly = true;
  private read?: { lots: Lot[]; refs: RegExp | null; tasks: Set<string>; ids: Set<string> };
  /** `.cadence/docs-ok.yaml` à côté du cadence.yaml lu ; null sans cadence.yaml. */
  private readonly docsOkFile: string | null;

  constructor(
    private readonly path: string,
    private readonly doc: Document,
    private readonly format: PlanFormat,
    config: string | undefined,
  ) {
    if (!isSeq(doc.get(format.lots))) throw new RafError(`${path} : la clé « ${format.lots} » doit porter la liste des lots (cadence.yaml : plan.lots)`);
    this.docsOkFile = config ? join(dirname(config), DOCS_OK_FILE) : null;
  }

  /** Sans champ `public` déclaré dans `fields`, pas de titre public à poser ni à lire, sauf si l'outil écrit déjà la clé `public` sur un lot. */
  get hasPublicField(): boolean {
    return !!this.format.fields.public || this.parsed().lots.some((l) => l.public !== undefined);
  }

  /** `visible` seulement si cadence.yaml le mappe (`plan.fields.visible`) ou si un lot l'écrit déjà sous ce nom. */
  get hasVisibleField(): boolean {
    return !!this.format.fields.visible || this.parsed().lots.some((l) => l.visible);
  }

  lots(): Lot[] {
    const ack = readDocsOkFile(this.docsOkFile);
    return this.parsed().lots.map((l) => (l.docsOk || !ack[l.id] ? l : { ...l, docsOk: ack[l.id] }));
  }

  /** Les identifiants du plan eux-mêmes, quelle que soit leur forme (`E-A2`, `NC2.4`, `B33/t1-fusion`). */
  refs(text: string): Ref[] {
    const { refs, tasks, ids } = this.parsed();
    if (!refs) return [];
    return [...text.matchAll(refs)].flatMap((m): Ref[] => {
      if (!m[2]) return [{ lot: m[1] }];
      if (tasks.has(`${m[1]}/${m[2]}`)) return [{ lot: m[1], task: m[2] }];
      // « B33/E-A2 » : deux lots séparés par une barre, pas une sous-tâche.
      return ids.has(m[2]) ? [{ lot: m[1] }, { lot: m[2] }] : [{ lot: m[1] }];
    });
  }

  rawEntries(): Record<string, unknown>[] {
    return (this.doc.get(this.format.lots) as YAMLSeq).toJSON() as Record<string, unknown>[];
  }

  archiveFiles(): string[] {
    return [];
  }

  heldFiles(): string[] {
    return this.docsOkFile ? [DOCS_OK_FILE] : [];
  }

  /** L'acquittement va dans le fichier docs-ok de cadence, le plan n'est pas touché. */
  acknowledgeDocs(ref: string, reason: string, today: Day): void {
    const file = this.docsOkFile;
    if (!file) throw new RafError(`plan en lecture seule : ${this.path} est tenu par un autre outil — pas de cadence.yaml lu, donc pas de ${DOCS_OK_FILE} où acquitter`);
    if (!this.lots().some((l) => l.id === ref)) throw new RafError(`lot inconnu : ${ref}`);
    const doc = existsSync(file) ? parseDocument(readFileSync(file, 'utf8')) : new Document({});
    if (doc.errors.length > 0) throw new RafError(`${file} : ${doc.errors[0].message}`);
    if (!isMap(doc.contents)) doc.contents = doc.createNode({}) as YAMLMap;
    const entry = doc.createNode({ date: today, reason }) as YAMLMap;
    entry.flow = true;
    doc.set(ref, entry);
    if (!existsSync(file)) doc.commentBefore = ' Écarts docs.sync acquittés (raf docs-ok) pour un plan tenu par un autre outil, lu par raf check.';
    writeUnlessDry(file, doc.toString({ lineWidth: 0 }));
  }

  private parsed(): NonNullable<ForeignPlan['read']> {
    if (!this.read) {
      const lots = foreignLots(this.rawEntries(), this.format);
      const ids = lots.map((l) => l.id).sort((a, b) => b.length - a.length);
      this.read = {
        lots,
        ids: new Set(ids),
        tasks: new Set(lots.flatMap((l) => l.tasks.map((t) => `${l.id}/${t.id}`))),
        refs: ids.length
          ? new RegExp(`(?<![\\w/.-])(${ids.map(escapeRe).join('|')})(?:/([\\w-]+(?:\\.[\\w-]+)*))?(?![\\w-]|${DOTTED})`, 'g')
          : null,
      };
    }
    return this.read;
  }
}
