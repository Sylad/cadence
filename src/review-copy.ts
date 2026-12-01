// L981 : la revue de code d'un lot tapée pendant que son cadence run tient la branche, avant qu'il s'intègre. Le code relu est sur la branche du run,
// pas encore sur main : la revue fige le dernier commit du lot sur cette branche ; le rebase de l'intégration le recopie sous un autre sha, que la
// revue couvre tant que son diff est le même (`git patch-id`, comme `git cherry`).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tryGit, type Commit } from './git.js';
import { repoHolders } from './repo-held.js';

/** git sans les variables GIT_* d'un hook (GIT_INDEX_FILE, GIT_DIR désignent l'arbre principal) ; la sortie, null en échec. */
function gitOut(cwd: string, args: string[], input?: string): string | null {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const r = spawnSync('git', args, { cwd, env, input, encoding: 'utf8', maxBuffer: 256 << 20 });
  return r.status === 0 ? r.stdout : null;
}

/** Le patch-id stable de chaque commit (hors commits de fusion) : deux commits de même diff ont le même. */
function patchIds(root: string, shas: string[]): Map<string, string> {
  const ids = new Map<string, string>();
  if (!shas.length) return ids;
  const patches = gitOut(root, ['show', '--no-color', '--no-ext-diff', '--format=commit %H', '-p', ...shas]);
  const out = patches === null ? null : gitOut(root, ['patch-id', '--stable'], patches);
  for (const line of (out ?? '').split('\n')) {
    const [id, sha] = line.trim().split(/\s+/);
    if (id && sha) ids.set(sha, id);
  }
  return ids;
}

/**
 * La copie de `reviewed` parmi `candidates` (du plus récent au plus ancien) : le premier de même diff, `reviewed` lui-même s'il y est ; null quand
 * le commit relu n'est plus dans le dépôt ou qu'aucun candidat n'a son diff (contenu changé au rebase : il est à relire).
 */
export function rebasedCopy(root: string, reviewed: string, candidates: string[]): string | null {
  if (candidates.includes(reviewed)) return reviewed;
  if (!candidates.length || tryGit(root, ['cat-file', '-e', `${reviewed}^{commit}`]) === null) return null;
  const ids = patchIds(root, [reviewed, ...candidates]);
  const want = ids.get(reviewed);
  return want === undefined ? null : (candidates.find((c) => ids.get(c) === want) ?? null);
}

/**
 * Les commits que les cadence runs vivants qui tiennent la branche de `root` ont faits dans leur worktree, pas encore sur cette branche (du plus récent
 * au plus ancien), lus par `read` sur la plage `<branche>..<tête du worktree>`. Vide sans run qui tient, ou quand son worktree ne se lit pas.
 */
export function runBranchCommits(root: string, read: (range: string) => Commit[]): Commit[] {
  const branch = tryGit(root, ['symbolic-ref', '-q', '--short', 'HEAD']);
  if (!branch) return [];
  return repoHolders(root, false)
    .filter((h) => h.kind === 'run' && h.branch === branch && h.worktree && existsSync(h.worktree))
    .flatMap((h) => {
      const head = gitOut(h.worktree!, ['rev-parse', '--verify', '-q', 'HEAD'])?.trim();
      return head ? read(`${branch}..${head}`) : [];
    });
}
