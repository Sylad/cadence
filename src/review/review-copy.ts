// La revue de code d'un lot tapée pendant que son cadence run tient la branche, avant qu'il s'intègre. Le code relu est sur la branche du run,
// pas encore sur main : la revue fige le dernier commit du lot sur cette branche ; le rebase de l'intégration recopie les commits du lot sous d'autres sha,
// que la revue couvre chacun tant que son diff est le même (`git patch-id`, comme `git cherry`).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tryGit, type Commit } from '../git.js';
import { repoHolders } from '../repo/repo-held.js';

/** git sans les variables GIT_* d'un hook (GIT_INDEX_FILE, GIT_DIR désignent l'arbre principal) ; la sortie, null en échec. */
function gitOut(cwd: string, args: string[], input?: string): string | null {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const r = spawnSync('git', args, { cwd, env, input, encoding: 'utf8', maxBuffer: 256 << 20 });
  return r.status === 0 ? r.stdout : null;
}

/**
 * Le patch-id de chaque commit (hors commits de fusion) : deux commits de même diff ont le même. `--verbatim` (stable, sans retirer les blancs) :
 * revue L1094, deux ajouts Python, l'un indenté dans un `if` et l'autre exécuté sans condition, avaient le même patch-id `--stable` ; la revue du
 * premier couvrait le second. Un git trop ancien pour `--verbatim` (avant 2.39) n'en rend aucun : rien n'est couvert, tout reste à relire.
 */
export function patchIds(root: string, shas: string[]): Map<string, string> {
  const ids = new Map<string, string>();
  if (!shas.length) return ids;
  const patches = gitOut(root, ['show', '--no-color', '--no-ext-diff', '--format=commit %H', '-p', ...shas]);
  const out = patches === null ? null : gitOut(root, ['patch-id', '--verbatim'], patches);
  for (const line of (out ?? '').split('\n')) {
    const [id, sha] = line.trim().split(/\s+/);
    if (id && sha) ids.set(sha, id);
  }
  return ids;
}

/**
 * Revue r1 : les commits de `candidates` qui sont la copie rebasée d'un commit relu (`reviewedSide` : les commits du lot dans l'histoire du commit relu,
 * hors de celle de la tête jugée), à diff égal (`git patch-id`, comme `git cherry`). CHAQUE commit du lot est jugé, pas seulement le dernier : un conflit
 * résolu dans le premier de deux commits change son diff, il reste à relire. Un commit qui n'a pas de copie relue — fait après la revue, commité sur main
 * pendant le run, de fusion (pas de patch-id) — reste à relire. Chaque commit relu ne couvre qu'une copie.
 */
export function rebasedCopies(root: string, reviewedSide: string[], candidates: string[]): Set<string> {
  const covered = new Set<string>();
  if (!reviewedSide.length || !candidates.length) return covered;
  const ids = patchIds(root, [...new Set([...reviewedSide, ...candidates])]);
  const left = new Map<string, number>();
  for (const sha of reviewedSide) {
    const id = ids.get(sha);
    if (id !== undefined) left.set(id, (left.get(id) ?? 0) + 1);
  }
  for (const sha of candidates) {
    const id = ids.get(sha);
    const n = id === undefined ? 0 : (left.get(id) ?? 0);
    if (n > 0) {
      left.set(id!, n - 1);
      covered.add(sha);
    }
  }
  return covered;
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
