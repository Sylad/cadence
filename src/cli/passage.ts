// L1290 : `raf done` d'un lot récurrent (`every:`) clôt un passage, pas le lot.
import { isNonConformingVerdict, lotRunWork, lotWork, planCommits, unreviewedCommits } from '../plan/audit.js';
import type { Day } from '../dates.js';
import type { Commit } from '../git.js';
import { linkCommits } from '../plan/link.js';
import { type Lot, type Plan, RafError, type Status } from '../plan/plan.js';
import { commitBetweenPasses, dueLine, isRecurring } from '../plan/recurring.js';
import { typedAt } from './gates.js';

/** Le passage est-il déjà clos ? Le lot est à faire, `last:` est au jour du `raf done` ou après, et aucun travail n'a suivi. */
export function passAlreadyClosed(plan: Plan, root: string, lot: Lot, day: Day): boolean {
  if (!isRecurring(lot) || lot.status !== 'todo' || lot.last === undefined || lot.last < day) return false;
  return lotWork(plan, root, lot.id).length === 0 && lotRunWork(plan, root, lot.id).length === 0;
}

/**
 * Ce que `raf done <ref>` va clore : null pour un autre statut, un lot ordinaire, une sous-tâche ou un plan en lecture seule. Un second `raf done` du même passage est
 * refusé : il effacerait l'échéance que le premier vient de poser. À lire avant `setStatus`, qui ferme le lot.
 */
export function passToClose(plan: Plan, root: string, ref: string, at: { status: Status; today: Day; now: Date; force: boolean }): Lot['passed'] | null {
  if (at.status !== 'done') return null;
  const lot = ref.includes('/') || plan.readonly ? undefined : plan.lots().find((l) => l.id === ref);
  if (!lot || !isRecurring(lot)) return null;
  if (!at.force && passAlreadyClosed(plan, root, lot, at.today)) {
    throw new RafError(`${ref} est déjà fait le ${lot.last}, ${dueLine(lot, at.today)} — un autre passage aujourd'hui : raf done ${ref} --force`);
  }
  const left = plan.reviewSince ? leftToReview(plan, root, lot) : [];
  const passed = { at: typedAt(at.now).toISOString() };
  const written = left.map((c) => Date.parse(c.authored ?? '')).filter((t) => !Number.isNaN(t));
  return written.length ? { ...passed, commits: new Date(Math.min(...written) - 1).toISOString() } : passed;
}

/** Les commits qu'un `--force` clôt sans revue conforme : ils restent à relire au passage suivant, au lieu de disparaître avec celui-ci. */
function leftToReview(plan: Plan, root: string, lot: Lot): Commit[] {
  return lot.review && isNonConformingVerdict(lot.review.verdict) ? lotWork(plan, root, lot.id) : unreviewedCommits(plan, root, lot.id);
}

/**
 * Ce que `raf start <ref>` note dans `passed.followups` : les commits citant le lot qu'il trouve, écrits après la clôture du passage, avant son échéance,
 * et pas après la frappe de la commande (mise en attente, elle est jouée plus tard : ce qu'un run a intégré entre-temps n'est pas une suite).
 */
export function followupsAtStart(plan: Plan, root: string, ref: string, { status, now }: { status: Status; now: Date }): string[] {
  const lot = status === 'doing' ? plan.lots().find((l) => l.id === ref) : undefined;
  if (!lot?.passed) return [];
  const [closed, typed] = [Date.parse(lot.passed.at), typedAt(now).getTime()];
  const cited = linkCommits(plan.lots(), planCommits(plan, root), plan.refs, 'tous').byLot.get(ref) ?? [];
  return cited.filter((c) => {
    const written = Date.parse(c.authored ?? '');
    return written > closed && written <= typed && commitBetweenPasses({ ...lot, status: 'todo' }, c);
  }).map((c) => c.sha);
}

/**
 * Un `raf start` joué pour un `raf done` en attente (L1110) retirerait-il des commits de la revue que ce done exige ? Oui pour un lot récurrent qui a
 * du travail non relu : le start les prendrait pour des suites du passage clos. Rien n'est alors démarré, le done reste en attente.
 */
export function startWouldDropReview(plan: Plan, root: string, ref: string): boolean {
  const lot = plan.lots().find((l) => l.id === ref);
  return !!lot && isRecurring(lot) && !!plan.reviewSince && unreviewedCommits(plan, root, ref).length > 0;
}

/** La ligne à dire d'un changement de statut, le passage d'un lot récurrent (`passed`) clos au plan : « L1 → todo, passage du 2026-12-30 fait — prochain dans 30 j ». */
export function closePass(plan: Plan, ref: string, { status, today, passed }: { status: Status; today: Day; passed: Lot['passed'] | null }): string {
  if (!passed) return `${ref} → ${status}`;
  plan.closePass(ref, today, passed);
  return `${ref} → todo, passage du ${today} fait — ${dueLine(plan.lot(ref), today)}`;
}
