// L1290 : ce qu'un lot récurrent (`every:`) perd et garde au plan quand son passage se clôt, ou quand sa récurrence morte est relancée.
import { isMap, isSeq, type Document, type YAMLMap } from 'yaml';
import type { Day } from '../dates.js';
import type { Lot } from './plan.js';
import { putFlowKey, putKeyAfter } from './plan-window.js';
import { passText } from './verdict.js';

/** Ce qui est propre à un passage : retiré du lot quand il repart. */
const PASS_KEYS = ['started', 'finished', 'delivered', 'review', 'prior_reviews', 'ux', 'prior_ux', 'docs_ok', 'passed'];

/** Le nœud du lot repart à `todo` sans rien du passage clos : `last:` au jour donné (gardé sans jour), `passed:` quand un passage vient d'être clos. */
export function resetPass(doc: Document, node: YAMLMap, { last, passed }: { last?: Day; passed?: Lot['passed'] }): void {
  node.set('status', 'todo');
  if (last) putKeyAfter(doc, node, 'last', last, ['every']);
  for (const key of PASS_KEYS) node.delete(key);
  if (passed) putFlowKey(doc, node, 'passed', passed);
  const tasks = node.get('tasks');
  if (!isSeq(tasks)) return;
  for (const t of tasks.items) if (isMap(t) && t.get('status') !== 'dropped') t.set('status', 'todo');
}

/** Le dernier passage connu d'une récurrence morte : le jour où le lot a été clos, ou son `last:` s'il est postérieur. */
export const lastPass = (lot: Lot): Day | undefined => [lot.last, lot.finished].filter((d) => d !== undefined).sort().at(-1);

/** La note d'une récurrence relancée par `raf todo` : depuis quand elle était close, et ce que le passage avait de verdicts et de livraison. */
export function relaunchText(lot: Lot, reason: string): string {
  const why = reason.trim();
  return `récurrence relancée (était done${lot.finished ? ` depuis le ${lot.finished}` : ''})${passText(lot)}${why ? ` : ${why}` : ''}`;
}

/** Ce que `raf done` écrit dans `passed:` : la livraison déjà notée sur le lot y va, pour ne pas être notée une seconde fois à la suivante. */
export const passedOf = (lot: Lot, passed: NonNullable<Lot['passed']>): NonNullable<Lot['passed']> =>
  lot.delivered ? { ...passed, delivered: lot.delivered.sha } : passed;

/** Note la livraison du dernier passage clos dans `passed:` (le lot, à refaire, n'est pas livré, lui) ; rend le texte de la note datée. */
export function deliverPass(doc: Document, node: YAMLMap, lot: Lot, at: { date: Day; sha: string }): string {
  putFlowKey(doc, node, 'passed', { ...lot.passed, delivered: at.sha });
  return `passage du ${lot.last} livré le ${at.date} (${at.sha.slice(0, 7)})`;
}
