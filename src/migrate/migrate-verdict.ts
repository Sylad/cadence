// Un commit de `cadence migrate` ne rejoue pas la porte complète au push (L1031). migrate prouve que son changement est mécanique — la porte résolue de
// cadence.yaml est la même avant et après — et note, dans l'état partagé du dépôt, le blob d'avant et d'après de chaque fichier qu'il a écrit (cadence.yaml,
// le plan déplacé, les lecteurs du chemin qu'il a réécrits). Le pre-push (src/push/push-guard.ts) fait hériter à un commit le verdict de son parent quand
// ce commit porte toute une attestation — exactement ces fichiers, chacun passé du blob d'avant au blob d'après ; un commit partiel ou toute autre
// modification garde la porte.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { changedFiles, gitRoot, tryGit } from '../git.js';
import { resolvePorte } from '../porte/porte-config.js';
import { sharedStateDir } from '../session/state.js';

const FILE = 'migrations.json';
/** Attestations gardées : les plus récentes ; un push ne porte que des migrations récentes. */
const KEPT = 20;

/** Un fichier écrit par migrate : son blob avant et après (null : absent), chemin relatif à la racine du dépôt git. */
interface Change {
  file: string;
  before: string | null;
  after: string | null;
}

/** Le contenu d'un fichier de `root` (null : absent), lu avant puis après la migration. */
type Snapshot = Map<string, Buffer | null>;

export function snapshot(root: string, files: string[]): Snapshot {
  return new Map(files.map((f) => [f, existsSync(join(root, f)) ? readFileSync(join(root, f)) : null]));
}

/** La porte résolue d'un texte de cadence.yaml (sous porte:, ou orchestrate: avant la migration), en JSON ; null quand elle ne se lit pas. */
function resolvedGate(text: string | null): string | null {
  const dir = mkdtempSync(join(tmpdir(), 'cadence-migrate-'));
  try {
    const file = join(dir, 'cadence.yaml');
    writeFileSync(file, text ?? '');
    return JSON.stringify(resolvePorte(file, true));
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** L'id du blob que `git add` ferait de `content` à `path` (filtres du dépôt compris). */
function blobId(repo: string, path: string, content: Buffer): string {
  return execFileSync('git', ['hash-object', '--stdin', `--path=${path}`], { cwd: repo, input: content, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function readAll(repo: string): Change[][] {
  try {
    const raw = JSON.parse(readFileSync(join(sharedStateDir(repo), FILE), 'utf8')) as unknown;
    return Array.isArray(raw) ? raw.filter((a): a is Change[] => Array.isArray(a)) : [];
  } catch {
    return [];
  }
}

/**
 * Après la migration : note l'attestation des fichiers changés entre `before` et `after` (contenus de `root`), si la porte résolue de cadence.yaml est la
 * même des deux côtés. Rend vrai si notée ; faux hors d'un dépôt git, sans changement, ou quand la porte change (le commit rejouera alors la porte).
 */
export function attestMigration(root: string, configFile: string, before: Snapshot, after: Snapshot): boolean {
  const repo = gitRoot(root);
  if (!repo) return false;
  const text = (s: Snapshot) => s.get(configFile)?.toString('utf8') ?? null;
  const gateBefore = resolvedGate(text(before));
  if (gateBefore === null || gateBefore !== resolvedGate(text(after))) return false;
  const changes: Change[] = [];
  for (const [file, was] of before) {
    const now = after.get(file) ?? null;
    if (was === now || (was && now && was.equals(now))) continue;
    const path = relative(repo, join(root, file)).split('\\').join('/');
    changes.push({ file: path, before: was && blobId(repo, path, was), after: now && blobId(repo, path, now) });
  }
  if (changes.length === 0) return false;
  const all = [...readAll(repo), changes].slice(-KEPT);
  const f = join(sharedStateDir(repo), FILE);
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(all, null, 2)}\n`);
  renameSync(tmp, f);
  return true;
}

/** Le blob de `file` au commit `rev`, null s'il n'y est pas. */
const blobAt = (repo: string, rev: string, file: string): string | null => tryGit(repo, ['rev-parse', '--verify', '-q', `${rev}:${file}`]) || null;

/**
 * `sha` (un seul parent, `parent`) est-il un commit de migrate : il porte TOUTE une même attestation — l'ensemble de ses fichiers changés est exactement
 * celui des fichiers attestés, chacun passé du blob d'avant (au parent) au blob d'après (au commit). Un commit partiel (le lecteur réécrit seul, le seul
 * `git mv` du plan) ne l'est pas : son arbre peut être rouge. Un commit sans fichier, ou qui touche un seul fichier hors de l'attestation, ne l'est pas non plus.
 */
export function isMigrateCommit(repo: string, sha: string, parent: string): boolean {
  const files = new Set(changedFiles(repo, sha));
  if (files.size === 0) return false;
  return readAll(repo).some((changes) => changes.length === files.size
    && changes.every((c) => files.has(c.file) && blobAt(repo, parent, c.file) === c.before && blobAt(repo, sha, c.file) === c.after));
}
