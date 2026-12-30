import { diffDays, type Day } from '../dates.js';
import type { Commit } from '../git.js';
import type { Lot } from './plan.js';

export function isRecurring(lot: Lot): boolean {
  return lot.every !== undefined && (lot.status === 'todo' || lot.status === 'doing');
}

/** Récurrence morte (L1290) : un lot `every:` clos par une version où `raf done` y mettait fin ; il ne revient plus jamais. */
export const isDeadRecurrence = (lot: Lot): boolean => lot.every !== undefined && lot.status === 'done';

/** Retard en jours sur l'échéance (`last`, sinon `created`, sinon `started`, + `every`) : négatif tant qu'elle n'est pas là. */
export function dueDays(lot: Lot, today: Day): number {
  const from = lot.last ?? lot.created ?? lot.started ?? today;
  return diffDays(from, today) - (lot.every ?? 0);
}

export function dueLine(lot: Lot, today: Day): string {
  const late = dueDays(lot, today);
  if (late > 0) return `dû depuis ${late} j`;
  return late === 0 ? "dû aujourd'hui" : `prochain dans ${-late} j`;
}

/** Les lots récurrents ouverts, du plus en retard au moins en retard — partagé par raf now et session start. */
export function recurringByDue(lots: Lot[], today: Day): Lot[] {
  return lots.filter(isRecurring).sort((a, b) => dueDays(b, today) - dueDays(a, today));
}

/**
 * Lot récurrent en sommeil : `todo`, son échéance n'est pas là (L1290). Lui seul reste hors du tirage ; échu ou démarré, un lot récurrent se tire et se
 * suit comme un autre.
 */
export function isDormant(lot: Lot, today: Day): boolean {
  return lot.every !== undefined && lot.status === 'todo' && dueDays(lot, today) < 0;
}

/** Les lots récurrents échus et à faire, du plus en retard au moins en retard : ceux que le tour compte en ⚠. */
export const dueRecurring = (lots: Lot[], today: Day): Lot[] =>
  recurringByDue(lots, today).filter((l) => l.status === 'todo' && !isDormant(l, today));

/** Ce qu'un passage clos dit de lui (`passed:`, écrit par `raf done`) avec la clé `last:` du lot. */
type Passage = Pick<Lot, 'every' | 'last' | 'passed'>;

/**
 * Le commit est-il d'un passage déjà clos ? Jugé sur sa date d'auteur, qu'un rebase garde ; `passed` l'emporte sur `last`. Sans `passed` (`last:` posé à
 * la main), le jour du commit suffit : ceux du jour de `last` sont du passage clos.
 */
export function commitOfPastPass(lot: Passage, c: Pick<Commit, 'day' | 'authored'>): boolean {
  if (lot.every === undefined) return false;
  if (!lot.passed) return lot.last !== undefined && c.day <= lot.last;
  const until = Date.parse(lot.passed.commits ?? lot.passed.at);
  const written = Date.parse(c.authored ?? '');
  return Number.isNaN(written) ? lot.last !== undefined && c.day <= lot.last : written <= until;
}

/** Un run (ou un lancement du moteur) commencé à `startedAt` est-il d'un passage déjà clos ? Faux quand l'un des deux instants manque. */
export function runOfPastPass(lot: Passage | undefined, startedAt: string | undefined): boolean {
  if (lot?.every === undefined || !lot.passed || !startedAt) return false;
  return Date.parse(startedAt) <= Date.parse(lot.passed.at);
}

/** `runs` sans ceux d'un passage clos de leur lot : un run intégré il y a un mois ne dit rien du passage à faire. */
export function runsOfThisPass<R extends { debut?: string }>(runs: Map<string, R>, lots: (Passage & { id: string })[]): Map<string, R> {
  const past = lots.filter((l) => runOfPastPass(l, runs.get(l.id)?.debut));
  if (!past.length) return runs;
  const kept = new Map(runs);
  for (const l of past) kept.delete(l.id);
  return kept;
}
