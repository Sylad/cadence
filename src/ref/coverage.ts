import { resolve } from 'node:path';
import type { Io } from '../cli/context.js';
import { RafError, type Lot, type Plan } from '../plan/plan.js';
import { isProgramNote } from '../plan/notes-programme.js';
import { fichesDuDossier } from '../spec.js';
import { checkInventaire, readInventaire, TYPES } from './check.js';

type Obj = Record<string, unknown>;

/** Un id d'élément d'inventaire (`<slug>#<type>-<n>`, R9 de `ref check`) tel qu'un lot le cite dans son titre, son objectif ou ses notes. */
const ID_SOURCE = `[a-z0-9]+(?:-[a-z0-9]+)*#(?:${TYPES.join('|')})-[1-9]\\d*`;
/**
 * L1251 : bornée des deux côtés — `Doc#texte-1` n'est pas `oc#texte-1`, ni `doc#texte-1a` ou `doc#texte-1_b` un `doc#texte-1` : une lettre
 * collée rendrait couvert un élément que le lot ne cite pas.
 */
const ID_PATTERN = new RegExp(`(?<![\\p{L}\\p{N}_-])${ID_SOURCE}(?![\\p{L}\\p{N}_])`, 'gu');
/** Une ligne de `perimetre.hors_perimetre` d'une fiche qui justifie un élément non pris : `<id> : <raison>`. */
const JUSTIFICATION = new RegExp(`^\\s*(${ID_SOURCE})\\s*:\\s*(\\S.*)$`);

/** Les ids d'éléments d'inventaire cités dans un texte, sans doublon, dans l'ordre. */
export function idsInText(text: string): string[] {
  return [...new Set(text.match(ID_PATTERN) ?? [])];
}

/**
 * Les ids qu'un lot cite : son titre, son objectif (`goal:`) et les notes que le lead a écrites sur le lot. Les notes
 * que le programme pose (titre remplacé, mineur de revue, hypothèses…) et celles des sous-tâches ne comptent pas :
 * elles citent ce que le lot ne couvre plus ou ne couvre pas, et c'est le lot qui est fait ou non.
 */
export function lotIds(lot: Pick<Lot, 'title' | 'goal' | 'notes'>): string[] {
  return idsInText([lot.title, lot.goal ?? '', ...lot.notes.map((n) => n.text).filter((t) => !isProgramNote(t))].join('\n'));
}

/** Les éléments que la fiche d'un lot justifie comme non pris (`<id> : <raison>` dans `sujet.perimetre.hors_perimetre`), par id. */
export function nonPris(repo: string, specDir: string, lotId: string): Map<string, string> {
  const out = new Map<string, string>();
  const doc = fichesDuDossier(repo, specDir).find(({ doc }) => (doc.sujet as { lot?: unknown } | undefined)?.lot === lotId)?.doc;
  const sujet = doc?.sujet as { perimetre?: { hors_perimetre?: unknown } } | undefined;
  const lignes = sujet?.perimetre?.hors_perimetre;
  for (const l of Array.isArray(lignes) ? lignes : []) {
    const m = typeof l === 'string' ? JUSTIFICATION.exec(l) : null;
    if (m) out.set(m[1]!, m[2]!.trim());
  }
  return out;
}

/** Ce qui désigne un élément à l'œil : son libellé, sa question, son nom… (rien pour un jeton ou une table sans nom). */
function label(e: Obj): string {
  const text = [e.libelle, e.question, e.nom, e.contenu, e.figure, e.valeur].find((v) => typeof v === 'string' || typeof v === 'number');
  return text === undefined ? '' : ` « ${String(text).slice(0, 60)} »`;
}

function where(e: Obj): string {
  const source = e.source as { page: number; zone?: { x: number; y: number; l: number; h: number } };
  const zone = source.zone ? ` zone ${source.zone.x},${source.zone.y},${source.zone.l},${source.zone.h}` : '';
  return `p.${source.page}${zone}`;
}

interface Coverage {
  /** Un élément par ligne ✗ : aucun lot, ou des lots qui ne sont pas faits. */
  gaps: { id: string; text: string }[];
  /** Les écarts de la liste `exclusions` (id inconnu, raison absente) : jamais comptés comme une exclusion. */
  problems: string[];
  total: number;
  done: number;
  excluded: number;
}

/** Les exclusions écrites valides (id connu, raison non vide), et une ligne par exclusion refusée. */
function exclusionsOf(raw: unknown, known: Set<string>): { problems: string[]; excluded: Set<string> } {
  const problems: string[] = [];
  const excluded = new Set<string>();
  if (raw !== undefined && !Array.isArray(raw)) return { problems: ['exclusions : un tableau [{ id, raison }] est attendu'], excluded };
  (raw as unknown[] | undefined)?.forEach((x, i) => {
    const o = typeof x === 'object' && x !== null ? (x as Obj) : {};
    if (typeof o.id !== 'string' || !known.has(o.id)) problems.push(`exclusions[${i}].id : ${String(o.id)} ne désigne aucun élément de l'inventaire`);
    else if (typeof o.raison !== 'string' || o.raison.trim() === '') problems.push(`exclusions[${i}].raison : la raison de l'exclusion de ${o.id} est obligatoire`);
    else excluded.add(o.id);
  });
  return { problems, excluded };
}

type LotRef = { id: string; status: string };

/** Pourquoi un élément reste un écart : ses lots retenus le justifient non pris, ou ne sont pas faits, ou il n'en a aucun. */
function gapReason(id: string, mine: LotRef[], faits: LotRef[], justifies: (lotId: string) => Map<string, string>, maquettes: LotRef[] = []): string {
  if (faits.length) return `justifié non pris par la fiche de ${faits.map((l) => `${l.id} : ${justifies(l.id).get(id)}`).join(' ; ')}, sans exclusion écrite`;
  if (mine.length) return `lot non fait (${mine.map((l) => `${l.id} ${l.status}`).join(', ')})`;
  if (maquettes.length === 0) return 'aucun lot, aucune exclusion écrite';
  const par = maquettes.length === 1 ? `${maquettes[0]!.id} seul, la maquette` : `${maquettes.map((l) => l.id).join(', ')} seuls, des lots de maquette`;
  return `aucun lot de construction (cité par ${par}), aucune exclusion écrite`;
}

/**
 * `prevu` (L1251, fin d'un lot de maquette) : un lot ouvert compte déjà — l'élément a son lot de construction, fait ou à faire.
 * `maquette` : le lot de maquette qu'on clôt, qui ne construit rien de ce qu'il cite (revue du 18-12 : une note « lots à créer
 * pour <ids> » faisait disparaître tous les écarts) ; ses ids ne font que désigner son document.
 * `maquettes` : les autres lots déclarés maquette (`maquette: true`), qui ne construisent rien non plus — deux maquettes qui citent
 * les mêmes ids ne se servent pas l'une à l'autre de lot de construction.
 * `ids` : les ids cités par un lot, déjà lus par l'appelant qui juge plusieurs inventaires d'un coup (`lotIds` sinon).
 */
type Regle = { mode?: 'fait' | 'prevu'; maquette?: string; maquettes?: readonly string[]; ids?: (lot: Pick<Lot, 'id' | 'title' | 'goal' | 'notes'>) => string[] };

/**
 * Calcule la couverture d'un inventaire valide par les lots du plan (fait, abandonné compté pour rien) et par ses
 * exclusions écrites. Un lot fait dont la fiche justifie un élément comme non pris (`justifies`) ne le couvre pas :
 * l'élément reste un écart tant que le lead ne l'a pas exclu par écrit ou fait par un autre lot.
 */
export function computeCoverage(
  inventaire: Obj,
  lots: Pick<Lot, 'id' | 'title' | 'goal' | 'notes' | 'status'>[],
  justifies: (lotId: string) => Map<string, string> = () => new Map(),
  regle: Regle = {},
): Coverage {
  const elements = inventaire.elements as Obj[];
  const known = new Set(elements.map((e) => e.id as string));
  const byId = new Map<string, LotRef[]>();
  const idsDe = regle.ids ?? lotIds;
  for (const lot of lots) for (const id of idsDe(lot)) if (known.has(id)) byId.set(id, [...(byId.get(id) ?? []), { id: lot.id, status: lot.status }]);
  const { problems, excluded } = exclusionsOf(inventaire.exclusions, known);
  const gaps: Coverage['gaps'] = [];
  let done = 0;
  for (const e of elements) {
    const id = e.id as string;
    const cites = (byId.get(id) ?? []).filter((l) => l.status !== 'dropped');
    const mine = cites.filter((l) => l.id !== regle.maquette && !regle.maquettes?.includes(l.id));
    const faits = regle.mode === 'prevu' ? mine : mine.filter((l) => l.status === 'done');
    const pris = faits.filter((l) => !justifies(l.id).has(id));
    if (pris.length > 0) done++;
    else if (!excluded.has(id)) {
      const maquettes = cites.filter((l) => !mine.includes(l));
      gaps.push({ id, text: `${id} (${e.type} ${where(e)}${label(e)}) : ${gapReason(id, mine, faits, justifies, maquettes)}` });
    }
  }
  return { gaps, problems, total: elements.length, done, excluded: elements.length - done - gaps.length };
}

const USAGE = 'usage : cadence ref coverage <inventaire.json>';

/**
 * `cadence ref coverage <inventaire.json>` : l'inventaire de `--double` ou la lecture de `lectures/a.json` (le défaut
 * de `ref analyse`) ; 0 si tout élément a un lot fait ou une exclusion écrite, 1 sinon, 2 pour un appel mal formé ou un
 * fichier qui n'est pas un inventaire ou une lecture valide. Sans modèle, sans outil système.
 */
export function coverageCommand(args: string[], loadPlan: () => Plan, io: Io, fiches: { repo: string; specDir: string }): number {
  if (args.length !== 1) throw new RafError(USAGE);
  const path = resolve(io.cwd, args[0]!);
  const inventaire = readInventaire(path);
  const invalid = checkInventaire(inventaire);
  if (invalid.length > 0) throw new RafError(`ref coverage : ${path} n'est ni un inventaire ni une lecture valide (${invalid.length} écart(s), voir cadence ref check) : ${invalid[0]}`);
  const cache = new Map<string, Map<string, string>>();
  const justifies = (lotId: string): Map<string, string> => {
    if (!cache.has(lotId)) cache.set(lotId, nonPris(fiches.repo, fiches.specDir, lotId));
    return cache.get(lotId)!;
  };
  const c = computeCoverage(inventaire as Obj, loadPlan().lots(), justifies);
  for (const p of c.problems) io.out(`✗ ${p}`);
  for (const g of c.gaps) io.out(`✗ ${g.text}`);
  const left = c.gaps.length + c.problems.length;
  if (left > 0) {
    io.out(`${c.gaps.length} élément(s) sans lot fait ni exclusion écrite${c.problems.length ? `, ${c.problems.length} exclusion(s) refusée(s)` : ''} sur ${c.total}`);
    return 1;
  }
  io.out(`couverture complète : ${c.total} éléments (${c.done} par un lot fait, ${c.excluded} exclus avec leur raison)`);
  return 0;
}
