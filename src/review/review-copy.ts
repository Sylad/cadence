// La revue de code d'un lot tapée pendant que son cadence run tient la branche, avant qu'il s'intègre. Le code relu est sur la branche du run,
// pas encore sur main : la revue fige le dernier commit du lot sur cette branche ; le rebase de l'intégration recopie les commits du lot sous d'autres sha,
// que la revue couvre chacun tant que son diff est le même (`git patch-id`, comme `git cherry`).
import { existsSync } from 'node:fs';
import { tryGit, type Commit } from '../git.js';
import { repoHolders } from '../repo/repo-held.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

/** git sans les variables GIT_* d'un hook (GIT_INDEX_FILE, GIT_DIR désignent l'arbre principal) ; la sortie, null en échec. */
function gitOut(cwd: string, args: string[], input?: string): string | null {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const r = gitSpawnSync(args, { cwd, env, input, encoding: 'utf8', maxBuffer: 256 << 20 });
  return r.status === 0 ? r.stdout : null;
}

/** git sur des octets : la sortie brute (des fichiers entiers, `cat-file --batch`), null en échec. */
function gitRaw(cwd: string, args: string[], input: string): Buffer | null {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const r = gitSpawnSync(args, { cwd, env, input, maxBuffer: 256 << 20 });
  return r.status === 0 ? r.stdout : null;
}

/**
 * L'empreinte de chaque commit (hors commits de fusion) : deux commits ont la même quand l'un est la copie de l'autre (rebase, cherry-pick).
 * - `git patch-id --verbatim` (stable, sans retirer les blancs) : revue L1094, deux ajouts Python, l'un indenté dans un `if` et l'autre exécuté sans
 *   condition, avaient le même patch-id `--stable` ; la revue du premier couvrait le second.
 * - la place de chaque bloc du diff (seconde revue L1094) : le patch-id ne lit ni les numéros de ligne ni l'en-tête des blocs, donc le même ajout
 *   dans deux fonctions au contexte identique avait la même empreinte — le commit resté sur la branche passait pour « déjà intégré ». La place est le
 *   rang du bloc parmi les endroits du fichier d'avant où ses lignes (contexte et retraits) se retrouvent à l'identique : elle ne bouge pas quand
 *   un rebase décale les lignes, et distingue la première fonction de la seconde.
 * Un git trop ancien pour `--verbatim` (avant 2.39) n'en rend aucune : rien n'est couvert, tout reste à relire.
 */
export function patchIds(root: string, shas: string[]): Map<string, string> {
  const ids = new Map<string, string>();
  if (!shas.length) return ids;
  // préfixes a/ et b/ imposés (diff.noprefix, diff.mnemonicPrefix d'un réglage local changeraient les en-têtes lus plus bas)
  const show = ['-c', 'core.quotePath=false', 'show', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '--format=commit %H', '-p'];
  const patches = gitOut(root, [...show, ...shas]);
  const out = patches === null ? null : gitOut(root, ['patch-id', '--verbatim'], patches);
  if (!out) return ids;
  const places = hunkPlaces(root, patches!);
  for (const line of out.split('\n')) {
    const [id, sha] = line.trim().split(/\s+/);
    if (id && sha) ids.set(sha, `${id}:${places.get(sha) ?? ''}`);
  }
  return ids;
}

/** Un bloc de diff : son commit, le fichier d'avant (null : fichier neuf, ou nom que git cite entre guillemets), sa première ligne, ses lignes d'avant. */
interface Hunk {
  sha: string;
  path: string | null;
  start: number;
  old: string[];
}

/** Les blocs de la sortie de `git show -p` (`commit <sha>` en tête de chaque commit) ; les diffs combinés des fusions (`@@@`) n'en donnent pas. */
function readHunks(patches: string): Hunk[] {
  const hunks: Hunk[] = [];
  const s: { sha: string; path: string | null; left: number; right: number } = { sha: '', path: null, left: 0, right: 0 };
  for (const line of patches.split('\n')) {
    // dans un bloc, les comptes de son en-tête décident : une ligne de contenu « --- a/x » ou « commit … » n'est pas un en-tête
    if (s.left > 0 || s.right > 0) hunkLine(hunks.at(-1)!, s, line);
    else headerLine(hunks, s, line);
  }
  return hunks;
}

/** Une ligne d'un bloc : contexte et retrait vont aux lignes d'avant ; « \ No newline at end of file » n'est pas une ligne. */
function hunkLine(hunk: Hunk, s: { left: number; right: number }, line: string): void {
  const kind = line[0];
  if (kind === '\\') return;
  if (kind !== '-') s.right--;
  if (kind === '+') return;
  s.left--;
  hunk.old.push(line.slice(1));
}

/** Une ligne hors bloc : le commit, le fichier d'avant, ou l'en-tête d'un bloc (ses comptes de lignes, 1 quand il est tu). */
function headerLine(hunks: Hunk[], s: { sha: string; path: string | null; left: number; right: number }, line: string): void {
  const commit = /^commit ([0-9a-f]{40,64})$/.exec(line);
  const at = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
  if (commit) [s.sha, s.path] = [commit[1]!, null];
  else if (line.startsWith('--- ')) s.path = line.startsWith('--- a/') ? line.slice(6).replace(/\t$/, '') : null;
  else if (at) {
    [s.left, s.right] = [Number(at[2] ?? 1), Number(at[3] ?? 1)];
    hunks.push({ sha: s.sha, path: s.path, start: Number(at[1]), old: [] });
  }
}

/** Les fichiers `specs` (`<sha>^:<chemin>`) lus d'un seul `git cat-file --batch`, en lignes ; absent : fichier introuvable ou illisible. */
function readBlobs(root: string, specs: string[]): Map<string, string[]> {
  const blobs = new Map<string, string[]>();
  const raw = specs.length ? gitRaw(root, ['cat-file', '--batch'], `${specs.join('\n')}\n`) : null;
  let at = 0;
  for (const spec of raw ? specs : []) {
    const nl = raw!.indexOf(10, at);
    if (nl < 0) break;
    const head = raw!.toString('utf8', at, nl);
    at = nl + 1;
    const size = / (\d+)$/.exec(head);
    if (!size) continue; // « <spec> missing »
    const end = at + Number(size[1]);
    if (/ blob \d+$/.test(head)) blobs.set(spec, raw!.toString('utf8', at, end).split('\n'));
    at = end + 1;
  }
  return blobs;
}

/**
 * La place des blocs de chaque commit, « rang,rang,… » dans l'ordre du diff : pour un bloc, le nombre d'endroits du fichier d'avant, plus haut que
 * lui, où ses lignes d'avant se retrouvent à l'identique. « ? » quand le fichier d'avant ne se lit pas : seul le patch-id distingue alors.
 */
function hunkPlaces(root: string, patches: string): Map<string, string> {
  const hunks = readHunks(patches);
  const spec = (h: Hunk): string => `${h.sha}^:${h.path}`;
  const located = new Set(hunks.filter((h) => h.path !== null && h.old.length > 0));
  const blobs = readBlobs(root, [...new Set([...located].map(spec))]);
  const places = new Map<string, string[]>();
  for (const h of hunks) {
    const lines = located.has(h) ? blobs.get(spec(h)) : [];
    places.set(h.sha, [...(places.get(h.sha) ?? []), lines ? String(rank(lines, h)) : '?']);
  }
  return new Map([...places].map(([sha, p]) => [sha, p.join(',')]));
}

/** Le nombre d'endroits de `lines`, avant la ligne `start` du bloc, où ses lignes d'avant se retrouvent toutes. */
function rank(lines: string[], h: Hunk): number {
  let n = 0;
  for (let k = 0; k < h.start - 1 && k + h.old.length <= lines.length; k++) {
    if (h.old.every((l, i) => lines[k + i] === l)) n++;
  }
  return n;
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
