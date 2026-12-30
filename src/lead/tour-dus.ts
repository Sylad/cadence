import type { Day } from '../dates.js';
import type { Lot } from '../plan/plan.js';
import { dueLine, dueRecurring } from '../plan/recurring.js';
import { TITLE_MAX, truncate, type TourRow } from './lead.js';

/** Un lot récurrent échu du tour (L1290) : son retard en clair (« dû depuis 6 j »). */
interface DueLot {
  id: string;
  title: string;
  due: string;
}

/** Le champ `due` d'une ligne du tour : les lots récurrents échus et pas démarrés, du plus en retard au moins en retard ; absent quand aucun. */
export interface DueRow {
  due?: DueLot[];
}

/** Ce champ, lu au plan : vide quand aucun lot récurrent n'est échu. */
export function dueOf(lots: Lot[], today: Day): DueRow {
  const due = dueRecurring(lots, today).map((l) => ({ id: l.id, title: l.title, due: dueLine(l, today) }));
  return due.length ? { due } : {};
}

/** Un ⚠ par projet qui a des lots récurrents échus et pas démarrés : leur nombre, puis chacun avec son retard. */
export function tourDueLines(rows: Pick<TourRow, 'project' | 'due'>[]): string[] {
  return rows.flatMap((r) => (r.due?.length
    ? [`⚠ ${r.project} · ${r.due.length} récurrent(s) échu(s) à refaire : ${r.due.map((d) => `${d.id} ${truncate(d.title, TITLE_MAX)} (${d.due})`).join(', ')}`]
    : []));
}
