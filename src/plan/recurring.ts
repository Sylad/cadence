import { diffDays, toDay, type Day } from '../dates.js';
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

/** Ce que le hook post-commit dit d'un lot en sommeil : passage clos du jour (rien à refaire), sinon la commande qui note le passage. */
export function dormantLine(lot: Lot, today: Day, readonly: boolean): string {
  const said = `raf: ${lot.id} est récurrent (${dueLine(lot, today)})`;
  if (lot.last !== undefined && lot.last >= today) return `${said}, passage du ${lot.last} fait`;
  return readonly ? said : `${said} — refait : raf done ${lot.id}`;
}

/** Les lots récurrents échus et à faire, du plus en retard au moins en retard : ceux que le tour compte en ⚠. */
export const dueRecurring = (lots: Lot[], today: Day): Lot[] =>
  recurringByDue(lots, today).filter((l) => l.status === 'todo' && !isDormant(l, today));

/** Ce qu'un passage clos dit de lui (`passed:`, écrit par `raf done`) avec les clés `last:`, `status:` et `started:` du lot. */
type Passage = Pick<Lot, 'every' | 'last' | 'passed'> & Partial<Pick<Lot, 'status' | 'started'>>;
/** Ce que la règle des passages lit d'un commit. */
type PassCommit = Pick<Commit, 'day' | 'authored'> & Partial<Pick<Commit, 'sha'>>;

/**
 * Le lot vu par un geste qui le nomme (`raf done`, `raf review`, `raf commits`, la garde du push) : tant que son passage n'est pas ouvert par
 * `raf start`, ce qui a été écrit depuis la dernière clôture est le travail de ce geste, à relire comme celui de tout lot. Le tirage, lui, lit le
 * lot tel quel : ces commits ne le retiennent pas à l'échéance.
 */
export function unopenedPass<L extends Passage>(lot: L): L {
  if (lot.every === undefined || lot.status !== 'todo' || lot.last === undefined) return lot;
  return { ...lot, status: 'doing', started: lot.last, ...(lot.passed ? { passed: { ...lot.passed, followups: undefined } } : {}) } as L;
}

/**
 * Le commit précède-t-il l'ouverture du passage suivant ? Jamais à l'échéance (`last` + `every`) ni après, quel que soit le statut. Avant elle, oui tant
 * que le lot est `todo` ; le lot `doing`, quand il est écrit avant le jour `started`, ou avant la clôture `passed.at`, ou que `raf start` l'a trouvé là
 * (`passed.followups`, liste close : une heure ne dit pas l'ordre d'un commit et d'un raf start de la même seconde, ni celui d'un cherry-pick). Faux
 * sans passage fait (`last` absent). Un passage clos par `--force` sans revue se livre comme celui d'un lot `done`.
 */
export function commitBetweenPasses(lot: Passage, c: PassCommit): boolean {
  if (lot.every === undefined || lot.last === undefined || diffDays(lot.last, c.day) >= lot.every) return false;
  if (lot.status === 'todo') return true;
  if (lot.status !== 'doing' || lot.started === undefined) return false;
  if (c.day < lot.started) return true;
  return lot.passed !== undefined && (Date.parse(c.authored ?? '') <= Date.parse(lot.passed.at) || (lot.passed.followups?.includes(c.sha ?? '') ?? false));
}

/**
 * Le commit est-il d'un passage déjà clos ? Oui s'il est écrit (date d'auteur, qu'un rebase garde) avant la clôture `passed` — sans `passed` (`last:`
 * posé à la main, récurrence relancée), au plus tard le jour de `last` — ou après elle mais avant l'ouverture du passage suivant (`commitBetweenPasses`) :
 * un correctif commité après `raf done` reste du passage clos, il ne retient ni ne charge le suivant. Seule exception, les commits que `raf done
 * --force` a clos sans revue (entre `passed.commits` et `passed.at`) : ils restent à relire au passage suivant.
 */
export function commitOfPastPass(lot: Passage, c: PassCommit): boolean {
  if (lot.every === undefined) return false;
  const written = Date.parse(c.authored ?? '');
  if (!lot.passed || Number.isNaN(written)) return (lot.last !== undefined && c.day <= lot.last) || commitBetweenPasses(lot, c);
  if (written <= Date.parse(lot.passed.commits ?? lot.passed.at)) return true;
  return written > Date.parse(lot.passed.at) && commitBetweenPasses(lot, c);
}

/**
 * Un run (ou un lancement du moteur) commencé à `startedAt` est-il d'un passage déjà clos ? Sans `passed` (`last:` posé à la main, récurrence morte
 * relancée), le jour du début suffit, comme pour un commit. Faux quand rien ne dit la fin du passage ou le début du run.
 */
export function runOfPastPass(lot: Passage | undefined, startedAt: string | undefined): boolean {
  const started = Date.parse(startedAt ?? '');
  if (lot?.every === undefined || Number.isNaN(started)) return false;
  if (!lot.passed) return lot.last !== undefined && toDay(new Date(started)) <= lot.last;
  return started <= Date.parse(lot.passed.at);
}

/** Un passage au moins est-il fait ? Vaut `done` pour ce qui attend le lot (gate, publication, issue) : un lot récurrent ne le reste pas (L1290). */
export const passDone = (lot: Lot): boolean => lot.status === 'done' || (isRecurring(lot) && lot.last !== undefined);

/** Le dernier passage clos n'a pas encore de livraison notée (`passed.delivered`). */
export const undeliveredPass = (lot: Lot): boolean => isRecurring(lot) && lot.passed !== undefined && lot.passed.delivered === undefined;

/** `runs` sans ceux d'un passage clos de leur lot : un run intégré il y a un mois ne dit rien du passage à faire. */
export function runsOfThisPass<R extends { debut?: string }>(runs: Map<string, R>, lots: (Passage & { id: string })[]): Map<string, R> {
  const past = lots.filter((l) => runOfPastPass(l, runs.get(l.id)?.debut));
  if (!past.length) return runs;
  const kept = new Map(runs);
  for (const l of past) kept.delete(l.id);
  return kept;
}
