import { isSeq, type Document, type YAMLMap, type YAMLSeq } from 'yaml';
import type { Day } from './dates.js';
import { archiveFiles, mergeArchived, PLACE_KEY } from './archive.js';
import { withExtras } from './plan-extras.js';
import { extractRefs, idRefs, type Ref } from './plan-ids.js';
import { normalizeLot } from './plan-read.js';
import { stateProblems } from './plan-states.js';
import type { Lot, PlanReader, PlanSettings } from './plan-types.js';

/** Ce que la lecture native emprunte au `Plan` qui l'écrit : l'archive est chargée une fois et partagée avec l'écriture. */
export interface NativeHost {
  prefix(): string;
  readonly archiveDir: string;
  /** Les entrées des fichiers d'année, telles qu'écrites (`place:` compris). */
  archived(): Record<string, unknown>[];
  /** Le nœud d'un lot, dans le plan ou dans son fichier d'année (marqué à réécrire). */
  lotNode(id: string): YAMLMap;
}

/** Le plan de raf (L606) : fichier actif et archive lus comme un seul plan, champs d'extension et états détaillés compris. */
export class NativeReader implements PlanReader {
  readonly readonly = false;
  readonly hasPublicField = true;
  readonly hasVisibleField = true;

  constructor(
    private readonly doc: Document,
    private readonly settings: PlanSettings,
    private readonly host: NativeHost,
  ) {
    const lots = doc.get('lots');
    if (!isSeq(lots)) doc.set('lots', doc.createNode([]));
    else lots.flow = false; // « lots: [] » écrit par init : passer en style bloc
  }

  lots(): Lot[] {
    // L396 : l'archive est un détail de stockage — les lots archivés reprennent leur place parmi ceux du fichier actif, comme un seul plan.
    const archived = this.host.archived();
    const read = (r: Record<string, unknown>) => withExtras(normalizeLot(r), r, this.settings.extras);
    const places = new Map(archived.flatMap((r) => (typeof r[PLACE_KEY] === 'string' || r[PLACE_KEY] === null ? [[String(r.id), (r[PLACE_KEY] as string | null) ?? ''] as const] : [])));
    const lots = mergeArchived(archived.map(read), this.rawEntries().map(read), places);
    const model = this.settings.states;
    return model ? lots.map((l) => ({ ...l, problems: [...l.problems, ...stateProblems(model, l)] })) : lots;
  }

  /** Préfixe et numéro (`L3`, `L3/t1`), ou `plan.idPattern` (L465). */
  refs(text: string): Ref[] {
    const { idPattern } = this.settings;
    return idPattern === undefined ? extractRefs(text, this.host.prefix()) : idRefs(text, this.host.prefix(), idPattern);
  }

  rawEntries(): Record<string, unknown>[] {
    return (this.doc.get('lots') as YAMLSeq).toJSON() as Record<string, unknown>[];
  }

  archiveFiles(): string[] {
    return archiveFiles(this.host.archiveDir);
  }

  heldFiles(): string[] {
    return [];
  }

  acknowledgeDocs(ref: string, reason: string, today: Day): void {
    const node = this.doc.createNode({ date: today, reason }) as YAMLMap;
    node.flow = true;
    this.host.lotNode(ref).set('docs_ok', node);
  }
}
