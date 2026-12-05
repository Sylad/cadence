import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { cp, lstat, mkdir, readdir, readlink, realpath, rm, stat, symlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { git, tryGit } from './git.js';

/** Dossiers ignorés de sortie de build : jamais liés dans un worktree, une commande de tests qui y écrit toucherait le build du dépôt vivant. */
const OUTPUT_DIRS = new Set(['dist', 'build', 'out', 'coverage', 'target', '.next', '.nuxt', '.output', '.angular', '.turbo', '.svelte-kit', '.parcel-cache']);

export { git, gitFailure } from './git.js';

const config = (repo: string, branch: string, key: string): string | null => tryGit(repo, 'config', '--local', '--get', `branch.${branch}.cadence-${key}`) || null;

/** La branche de départ du lot, notée dans la config git de sa branche à la création ; null si la branche n'est pas celle d'un worktree de cadence. */
export const baseBranchOf = (repo: string, branch: string): string | null => config(repo, branch, 'base');

/** Les worktrees enregistrés par git : chemin → branche (null en HEAD détaché). */
function registered(repo: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const text = tryGit(repo, 'worktree', 'list', '--porcelain') ?? '';
  for (const block of text.split(/\n\s*\n/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (!path) continue;
    out.set(path, /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null);
  }
  return out;
}

/**
 * Les dossiers et fichiers ignorés du dépôt vivant les plus hauts, hors `.cadence` et sorties de build : ce que les
 * worktrees relient et que `verify --gate` copie.
 */
export function ignoredDeps(repo: string): string[] {
  return git(repo, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory').split('\n').map((f) => f.replace(/\/$/, ''))
    .filter((f) => f && !f.startsWith('.cadence') && !f.split('/').some((p) => OUTPUT_DIRS.has(p)));
}

/**
 * Les dépendances que `verify --gate` copie quand `porte.worktreeDeps` est absente : les `node_modules` de tout niveau et le `.venv`. Rien d'autre
 * (données, `.env`) : trop gros, ou secret.
 */
export const isCopiedDep = (name: string): boolean => ['node_modules', '.venv'].includes(basename(name));

/**
 * Copie dans le worktree `dir` ces dépendances du dépôt vivant, au lieu de les y relier : un outil qui refuse de
 * charger un `node_modules` lié depuis un autre arbre (Astro : « Could not load … ») les trouve chez lui. Asynchrone :
 * une copie synchrone de plusieurs centaines de Mo figerait la boucle d'événements, et le Ctrl-C reçu pendant ce temps
 * n'aurait aucun effet. Un dossier qui est lui-même un lien est copié par son contenu (copier le lien ne copierait
 * rien). Les liens relatifs du dossier qui restent dans le dépôt (espaces de travail) sont copiés tels quels : ils
 * pointent dans la copie. Ceux qui en sortent (`file:../voisin`, `link:`) pointeraient dans le vide depuis `dir` : ils
 * sont refaits vers leur cible vivante. Rend les chemins copiés ; un chemin dont le parent n'existe pas dans le
 * worktree est passé.
 */
export async function copyDeps(repo: string, dir: string, names: readonly string[]): Promise<string[]> {
  const copied: string[] = [];
  const repoReal = realpathSync(repo);
  for (const name of names) {
    const to = join(dir, name);
    if (existsSync(to) || !existsSync(dirname(to))) continue;
    let from = join(repo, name);
    try {
      from = realpathSync(from);
    } catch {
      continue; // lien mort : rien à copier
    }
    await cp(from, to, { recursive: true, verbatimSymlinks: true });
    // Un dossier venu d'hors du dépôt (lien) garde ses liens internes relatifs ; ses liens vers le reste du monde sont refaits vers leur cible vivante.
    const inside = !relative(repoReal, from).startsWith('..');
    await relinkOutside(inside ? repoReal : from, from, to);
    copied.push(name);
  }
  return copied;
}

/** Vrai si `p` est hors de `base` (deux vrais chemins). */
const outside = (base: string, p: string): boolean => {
  const rel = relative(base, p);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
};

/**
 * `porte.worktreeFiles` (L789) : copie dans le worktree `dir` les fichiers ou dossiers ignorés que les tests lisent, nommés par le projet (rien n'est
 * deviné : un `.env` ou des données ne sont jamais pris d'office). Copiés, pas reliés : un lien rendrait l'arbre principal à un test qui compare des
 * chemins par realpath (L455) ; un lien du dépôt vivant est copié par son contenu, s'il reste dans le dépôt. Rend `copied`, `missing` (absents de
 * l'arbre principal : rien à copier, l'appelant le dit), `present` (déjà dans la copie au sha, un fichier suivi : jamais écrasé) et `refused`, rien
 * copié ni écrit : un chemin dont le vrai chemin sort du dépôt (`.termes -> ../secret`, `etc -> /etc`), ou dont le dossier de destination sort de la
 * copie (un lien suivi au sha, `shared -> ../voisin`) ou n'y existe pas (lien mort, fichier à la place d'un dossier). Les dossiers parents absents de
 * la copie (ignorés eux aussi) sont créés un à un, chacun vérifié dans la copie.
 */
type FilesCopy = { copied: string[]; missing: string[]; present: string[]; refused: { name: string; why: string }[] };
export async function copyIgnoredFiles(repo: string, dir: string, names: readonly string[]): Promise<FilesCopy> {
  const out: FilesCopy = { copied: [], missing: [], present: [], refused: [] };
  const repoReal = realpathSync(repo);
  const dirReal = realpathSync(dir);
  for (const name of names) {
    let from: string;
    try {
      from = realpathSync(join(repo, name)); // absent ou lien mort : rien à copier
    } catch {
      out.missing.push(name);
      continue;
    }
    if (from === repoReal || outside(repoReal, from)) {
      out.refused.push({ name, why: `son vrai chemin ${from} sort du dépôt` });
      continue;
    }
    const parent = await destinationParent(dirReal, dir, dirname(name));
    if (typeof parent !== 'string') {
      out.refused.push({ name, why: parent.why });
      continue;
    }
    const target = join(parent, basename(name));
    if (await lstat(target).then(() => true, () => false)) {
      out.present.push(name);
      continue;
    }
    await cp(from, target, { recursive: true, verbatimSymlinks: true });
    if ((await stat(from)).isDirectory()) await relinkOutside(repoReal, from, target, { repoReal, dirReal });
    out.copied.push(name);
  }
  return out;
}
/**
 * Le vrai chemin, dans la copie `dirReal` (`dir` tel que donné), du dossier relatif `rel`, ses composants absents créés un à un ; ou la raison du
 * refus quand un composant existant (lien suivi au sha) mène hors de la copie, est un lien mort ou n'est pas un dossier. Rien n'est créé hors de la copie.
 */
async function destinationParent(dirReal: string, dir: string, rel: string): Promise<string | { why: string }> {
  let cur = dirReal;
  let shown = '';
  for (const part of rel === '.' ? [] : rel.split(/[\\/]/).filter(Boolean)) {
    shown = shown ? `${shown}/${part}` : part;
    const next = join(cur, part);
    const st = await lstat(next).catch(() => null);
    if (!st) {
      await mkdir(next);
      cur = next;
      continue;
    }
    let real: string;
    try {
      real = await realpath(next);
    } catch {
      return { why: `le dossier de destination ${shown} est un lien mort dans la copie ${dir}` };
    }
    if (outside(dirReal, real)) return { why: `le dossier de destination ${shown} sort de la copie ${dir} (vers ${real})` };
    if (!(await stat(real)).isDirectory()) return { why: `${shown} n'est pas un dossier dans la copie ${dir}` };
    cur = real;
  }
  return cur;
}

/**
 * Dans la copie `to` du dossier de vrai chemin `real`, refait vers leur cible vivante les liens dont la cible sort de `boundary`. Avec `into`
 * (`porte.worktreeFiles`), un lien absolu dont la cible est dans le dépôt `into.repoReal` est refait, relatif, vers le même chemin dans la copie
 * `into.dirReal` : tel quel, il rendrait l'arbre principal au test.
 */
async function relinkOutside(boundary: string, real: string, to: string, into?: { repoReal: string; dirReal: string }): Promise<void> {
  for (const e of await readdir(real, { withFileTypes: true })) {
    const realEntry = join(real, e.name);
    const copy = join(to, e.name);
    if (e.isSymbolicLink()) {
      let target: string;
      try {
        target = await realpath(realEntry);
      } catch {
        continue; // lien mort : recopié tel quel
      }
      if (outside(boundary, target)) {
        await rm(copy);
        await symlink(target, copy);
      } else if (into && isAbsolute(await readlink(realEntry))) {
        await rm(copy);
        await symlink(relative(dirname(copy), join(into.dirReal, relative(into.repoReal, target))) || '.', copy);
      }
    } else if (e.isDirectory()) {
      await relinkOutside(boundary, realEntry, copy, into);
    }
  }
}

/**
 * Au-delà de ce nombre de commits de la branche du dépôt absents de la branche gardée, la reprise est refusée : la reprise d'une branche à 6 conflits
 * connus a perdu 68,2 min de mur.
 */
const STALE_BASE_COMMITS = 100;

/**
 * L'âge d'une branche gardée par rapport à la branche du dépôt : `behind`, les commits de `base` qu'elle n'a pas, et `conflicts`, les fichiers que
 * `git merge-tree --write-tree` (fusion à blanc, rien n'est écrit dans l'arbre ni dans les branches) donne en conflit en la fusionnant dans `base`.
 * Un `merge-tree` illisible (git sans `--write-tree`, branche inconnue) ne donne aucun conflit : la reprise n'est pas refusée sur une mesure absente.
 */
export function branchStaleness(repo: string, branch: string, base: string): { behind: number; conflicts: string[] } {
  const behind = Number(tryGit(repo, 'rev-list', '--count', `refs/heads/${base}`, '--not', `refs/heads/${branch}`) ?? 0);
  try {
    execFileSync('git', ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', `refs/heads/${base}`, `refs/heads/${branch}`], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { behind, conflicts: [] };
  } catch (e) {
    const { status, stdout } = e as { status?: number; stdout?: unknown };
    // sortie sous `--name-only --no-messages -z` : le sha de l'arbre, puis un fichier en conflit par NUL (noms bruts, sans guillemets ni octal)
    return { behind, conflicts: status === 1 && typeof stdout === 'string' ? [...new Set(stdout.split('\0').slice(1).filter(Boolean))] : [] };
  }
}

/** Les conflits ou l'âge d'une branche, dits pour le journal : « main a N commit(s) d'avance et K conflit(s) (fichiers) ». */
function stalenessText(age: { behind: number; conflicts: string[] }): string {
  return `main a ${age.behind} commit(s) d'avance et ${age.conflicts.length} conflit(s)${age.conflicts.length ? ` (${age.conflicts.join(', ')})` : ''}`;
}

/**
 * Le refus d'une branche périmée (plus de `STALE_BASE_COMMITS` commits de retard, ou des conflits à la fusion à blanc), ou null ; le même texte pour
 * la reprise, le `--dry-run` et le tour du lead.
 */
export function staleRefusal(age: { behind: number; conflicts: string[] }): string | null {
  if (age.behind > STALE_BASE_COMMITS) return `${stalenessText(age)}, plus de ${STALE_BASE_COMMITS} commits d'avance : branche périmée`;
  return age.conflicts.length ? `${stalenessText(age)} : branche périmée` : null;
}

/** Nombre de commits de la branche du lot qui ne sont pas dans la branche du dépôt. */
export function unintegratedCommits(repo: string, branch: string, base: string): number {
  return Number(tryGit(repo, 'rev-list', '--count', `refs/heads/${branch}`, '--not', `refs/heads/${base}`) ?? 0);
}

export interface KeptTree {
  /** « projet:lot », tel que noté à la création. */
  lot: string;
  wave: string;
  branch: string;
  base: string;
  /** Chemin du worktree ; null quand git n'en connaît plus (la branche seule reste). */
  dir: string | null;
  dirExists: boolean;
  /** Instant de création (ms). */
  created: number;
  unintegrated: number;
}

/**
 * Les worktrees de lot que le dépôt garde (R19) : toute branche `cadence/*` reconnue (la config git de cadence y est). Rien n'est stocké ailleurs :
 * un worktree retiré a perdu sa branche, un worktree conservé reste listé tant que personne ne le retire (R20).
 */
export function keptTrees(repo: string): KeptTree[] {
  const trees = registered(repo);
  const dirOf = new Map([...trees].filter(([, b]) => b).map(([p, b]) => [b as string, p]));
  const branches = (tryGit(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/cadence/') ?? '').split('\n').filter(Boolean);
  const out: KeptTree[] = [];
  for (const branch of branches) {
    const base = baseBranchOf(repo, branch);
    if (!base) continue;
    const dir = dirOf.get(branch) ?? null;
    out.push({
      lot: config(repo, branch, 'lot') ?? branch,
      wave: branch.split('/')[1] ?? '?',
      branch,
      base,
      dir,
      dirExists: dir !== null && existsSync(dir),
      created: Number(config(repo, branch, 'created') ?? 0),
      unintegrated: unintegratedCommits(repo, branch, base),
    });
  }
  return out;
}

/** Âge lisible d'un worktree conservé : minutes, heures, puis jours. */
export function ageText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  return min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} j`;
}

/** Au-delà de ce nombre d'heures, une branche de lot gardée avec des commits non intégrés attend une décision : le tour du lead la marque ⚠. */
export const UNDECIDED_BRANCH_HOURS = 48;

/** Ces worktrees viennent d'avant 3.0.0 ; git les retire. */
export const KEPT_TITLE = 'worktrees de lot conservés, d\'avant le retrait des vagues (git worktree remove <chemin> puis git branch -D <branche> pour les retirer) :';

/** Une ligne par worktree conservé (R19) : dépôt, lot, âge, commits non intégrés, chemin. */
export const keptLine = (repoName: string, t: KeptTree, now = Date.now()): string =>
  `  ${repoName} · ${t.lot} · ${ageText(now - t.created)} · ${t.unintegrated} commit(s) non intégré(s) · ${t.dir ?? `(worktree absent, branche ${t.branch})`}`;
