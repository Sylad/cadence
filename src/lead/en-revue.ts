// L1094 : les lots neufs (tirables au tour, `todo` au plan) que `cadence suivant` et le moteur de lots ne proposent pas, parce qu'un travail déjà fait
// attend le lead. Vécu 07-12 : fonds-ecran L13 et avatar-pandora L88, finis et en revue, restés `todo` au plan, relancés deux fois.
// Revue L1094 (12-12) : les runs lancés depuis un worktree du dépôt, les commits restés sur une branche locale non intégrée (run délégué rendu
// sur `<machine>/<lot>`, run fini sans intégration) et une revue conforme retiennent aussi le lot ; seule une revue non conforme le rend tirable.
import type { Commit } from '../git.js';
import { tryGit } from '../git.js';
import type { Lot, Plan } from '../plan/plan.js';
import { linkCommits } from '../plan/link.js';
import { isNonConformingVerdict, planCommits, unreviewedByLot, workCommits } from '../plan/audit.js';
import { lastRunByLot, type LastRun } from '../perf/perf-runs.js';
import { patchIds } from '../review/review-copy.js';
import { conforme } from '../../scripts/revue-cle.mjs';

/** Les commits de travail d'un lot sur des branches locales hors de HEAD, et ceux d'entre eux que sa revue a relus. */
interface BranchWork {
  commits: Commit[];
  /** Les branches qui les portent (les deux premières, dans l'ordre de git). */
  branches: string[];
  /** Tous sont des ancêtres du commit relu par la revue du lot. */
  reviewed: boolean;
}

const plural = (n: number, word: string): string => `${n} ${word}${n > 1 ? 's' : ''}`;

/**
 * Les lots de `ids` retenus, id → raison (« L1 attend la revue (…) ») : un dernier run non clos qui n'est pas intégré (rendu au lead, fini sans
 * intégration, ou en cours, en attente d'une réponse ou du quota : il se reprend) ; des commits du lot dans HEAD que sa revue ne couvre pas
 * (`unreviewedByLot`, ceux que compte la porte de `raf done`) ; des commits du lot sur une branche locale hors de HEAD dont aucune copie n'est dans
 * HEAD (patch-id) ; une revue qui n'est pas « non conforme » (conforme : à clore ou à livrer). Un run clos (`cadence run --clore`) ou refusé au
 * lancement (aucune session, rien à relire) ne retient pas le lot. git illisible : aucun commit compté, les runs et la revue décident.
 */
export function inReview(plan: Plan, root: string, ids: string[]): Map<string, string> {
  if (!ids.length) return new Map();
  const runs = lastRunByLot(root);
  const head = headByLot(plan, root);
  const unreviewed = safe(() => unreviewedByLot(plan, root, ids, head), new Map<string, Commit[]>());
  const lots = new Map(plan.lots().map((l) => [l.id, l]));
  const branch = safe(() => branchWork(plan, root, ids, head, lots), new Map<string, BranchWork>());
  return new Map(ids.flatMap((id) => {
    const lot = lots.get(id);
    const reason = lot ? reviewReason(lot, runs.get(id), unreviewed.get(id)?.length ?? 0, branch.get(id)) : null;
    return reason === null ? [] : [[id, reason] as const];
  }));
}

function safe<T>(f: () => T, fallback: T): T {
  try {
    return f();
  } catch {
    return fallback;
  }
}

/** Les commits de chaque lot dans l'histoire de HEAD, d'un seul `git log` ; git illisible : aucun. */
const headByLot = (plan: Plan, root: string): Map<string, Commit[]> =>
  safe(() => linkCommits(plan.lots(), planCommits(plan, root), plan.refs).byLot, new Map());

/**
 * Les commits de travail de chaque lot de `ids` sur les branches locales, absents de HEAD (`git log --branches --not HEAD`, un seul appel), moins
 * ceux dont un commit du lot dans HEAD est la copie (même patch-id `--verbatim` : intégré par rebase, la branche n'a pas été retirée).
 */
function branchWork(plan: Plan, root: string, ids: string[], head: Map<string, Commit[]>, lots: Map<string, Lot>): Map<string, BranchWork> {
  const aside = linkCommits(plan.lots(), planCommits(plan, root, { range: ['--branches', '--not', 'HEAD'] }), plan.refs).byLot;
  const out = new Map<string, BranchWork>();
  for (const id of ids) {
    const work = workCommits(plan, root, aside.get(id) ?? []);
    if (!work.length) continue;
    const inHead = head.get(id) ?? [];
    const pids = patchIds(root, [...work, ...inHead].map((c) => c.sha));
    const copied = new Set(inHead.map((c) => pids.get(c.sha)).filter((x) => x !== undefined));
    const commits = work.filter((c) => {
      const pid = pids.get(c.sha);
      return pid === undefined || !copied.has(pid);
    });
    if (!commits.length) continue;
    const at = lots.get(id)?.review?.commit;
    const reviewed = !!at && commits.every((c) => tryGit(root, ['merge-base', '--is-ancestor', c.sha, at]) !== null);
    out.set(id, { commits, branches: branchesOf(root, commits[0]!.sha), reviewed });
  }
  return out;
}

/** Les branches locales qui portent `sha` (au plus deux). */
const branchesOf = (root: string, sha: string): string[] =>
  (tryGit(root, ['for-each-ref', '--contains', sha, '--format=%(refname:short)', 'refs/heads']) ?? '').split('\n').filter(Boolean).slice(0, 2);

/** Ce que dit une branche de travail non intégrée ; vide quand une revue non conforme l'a relue en entier (le lot est à reprendre). */
function branchText(b: BranchWork | undefined, review: Lot['review']): string {
  if (!b) return '';
  const where = `sur la branche ${b.branches.join(', ') || '(retirée)'}`;
  if (!b.reviewed) return `${plural(b.commits.length, 'commit')} ${where}, ni revu${b.commits.length > 1 ? 's' : ''} ni intégré${b.commits.length > 1 ? 's' : ''}`;
  return review && isNonConformingVerdict(review.verdict) ? '' : `${plural(b.commits.length, 'commit')} ${where}, relu${b.commits.length > 1 ? 's' : ''}, à intégrer`;
}

/** Pourquoi un lot neuf attend le lead, ou null : il se tire. */
function reviewReason(lot: Lot, run: LastRun | undefined, unreviewed: number, branch: BranchWork | undefined): string | null {
  const id = lot.id;
  const parts = [unreviewed ? `${plural(unreviewed, 'commit')} non revu${unreviewed > 1 ? 's' : ''}` : '', branchText(branch, lot.review)].filter(Boolean);
  const open = run && !run.clos && !run.sansSession ? run : undefined;
  if (open && open.etat !== 'integre') return `${id} attend la revue (run ${open.id} ${runState(open)}${parts.length ? ` ; ${parts.join(' ; ')}` : ''})`;
  if (parts.length) return `${id} attend la revue (${parts.join(' ; ')}${open ? `, run ${open.id} intégré` : ''})`;
  const verdict = lot.review?.verdict;
  if (verdict === undefined || isNonConformingVerdict(verdict)) return null;
  return conforme(verdict)
    ? `${id} relu conforme : à clore (raf done ${id}) ou à livrer, pas à relancer`
    : `${id} relu sans verdict tranché (« ${verdict.slice(0, 40)} ») : à trancher, pas à relancer`;
}

/** L'état d'un run ouvert non intégré : fini sans intégration, rendu au lead, ou en cours (il se reprend). */
function runState(run: LastRun): string {
  if (run.etat === 'fini-sans-integration') return `fini sans intégration : branche ${run.branche ?? '(inconnue)'} à revoir puis intégrer`;
  return run.fini ? `rendu au lead (${run.etat}) : l'intégrer, ou cadence run --clore ${run.id}` : `en ${run.etat}, se reprend par ce run`;
}
