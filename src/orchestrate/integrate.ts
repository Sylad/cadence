import { execFileSync } from 'node:child_process';
import { git, tryGit } from './git.js';
import { BASELINE } from '../../scripts/qualite.mjs';

/** Verrou d'intégration d'un dépôt (L279, R10) : dans l'état commun aux worktrees, au format du verrou d'orchestration, sous un autre nom. */
export const INTEGRATION_LOCK = 'orchestrate-integration.lock';
/** Attente du verrou d'intégration (R25) : une intégration dure un rebase et la relance des tests. */
export const INTEGRATE_WAIT_MS = 10 * 60_000;
export const INTEGRATE_POLL_MS = 1_000;
/** L670 : une attente du dépôt plus longue que cela est dite au journal (`onSlow`), avec ce qu'elle attend. */
export const WAIT_LOG_MS = 10_000;
/** Rebases rejoués quand la branche du dépôt avance pendant l'intégration (L364) : au-delà, le lot est rendu. */
export const MAX_REPLAYS = 2;

export type Grant = { ok: true; release: () => void } | { ok: false; holder: { wave: string; pid: number } };

/** Branche courante du dépôt (`main`), null en HEAD détaché (R24). */
export const repoBranch = (repo: string): string | null => tryGit(repo, 'symbolic-ref', '--short', '-q', 'HEAD') || null;

/** Point de départ de `rev` par rapport à la branche `base` : le dernier ancêtre commun. */
export const mergeBase = (cwd: string, rev: string, base: string): string => git(cwd, 'merge-base', rev, `refs/heads/${base}`);

export type Rebase = { kind: 'forwarded' } | { kind: 'rebased'; before: string; after: string; changelog: number; baseline: number; moved: number; settled: boolean; silent: boolean } | { kind: 'conflict'; files: string[]; detail: string };

/** Les lignes de journal d'un rebase réussi : une par résolution que le programme a faite à la place de git (CHANGELOG, base du cliquet), vide si git a tout fait seul. */
export function rebaseNotes(r: Extract<Rebase, { kind: 'rebased' }>, key: string): string[] {
  return [
    r.changelog > 0 && `${key} CHANGELOG.md : conflit d'ajout pur résolu par union sous [Unreleased] (${r.changelog} commit(s))`,
    r.baseline > 0 && `${key} ${BASELINE} : base recalculée sur main + baisses du lot (${r.baseline} commit(s))`,
    r.moved > 0 && `${key} CHANGELOG.md : ${r.moved} entrée(s) du lot replacée(s) sous [Unreleased], une publication a eu lieu pendant la branche`,
    r.silent && `${key} ${BASELINE} : base recomposée sur main + baisses du lot (fusion sans conflit de git corrigée)`,
    r.settled && `${key} CHANGELOG.md : une entrée finale par lot, les versions intermédiaires du lot écartées`,
  ].filter((n): n is string => typeof n === 'string');
}

/**
 * Patch-id stable (`git patch-id --stable`) du diff cumulé de `from` à `to` (R9) : le même diff reste le même quand le contexte se déplace, il change quand
 * une ligne du lot change. Vide quand il n'y a pas de diff.
 */
export function patchId(cwd: string, from: string, to: string): string {
  const diff = execFileSync('git', ['diff', '--no-color', '--no-ext-diff', from, to], { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024 * 512 });
  if (!diff) return '';
  return execFileSync('git', ['patch-id', '--stable'], { cwd, input: diff, encoding: 'utf8' }).trim().split(/\s+/)[0] ?? '';
}

/** Avance la branche courante du dépôt du lead jusqu'à la branche du lot, en fast-forward seulement (R8, R24) : l'arbre du lead ne reçoit que les fichiers du lot. */
export function advance(repo: string, branch: string): void {
  git(repo, 'merge', '--ff-only', '--quiet', `refs/heads/${branch}`);
}

/** Vrai quand la branche du dépôt n'est plus un ancêtre de celle du lot : elle a avancé depuis le rebase, l'avance rapide est impossible (L364). */
export const baseMoved = (repo: string, branch: string, base: string): boolean =>
  tryGit(repo, 'merge-base', '--is-ancestor', `refs/heads/${base}`, `refs/heads/${branch}`) === null;
