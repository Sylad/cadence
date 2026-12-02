// L868 : les fichiers dérivés du plan (sa copie publiée, les Nouveautés) suivent le plan partout où cadence le commite ou propose de le commiter.
// Vécu 02-12 (ol-companion L278) : après `cadence deliver`, le plan marqué livré laissait frontend/public/plan-data/plan.json et
// frontend/public/nouveautes-data/*.json périmés, le commit de plan du lead les oubliait et sa porte rougissait deux fois (plan-data, nouveautes-data).
import { spawnSync } from 'node:child_process';
import { dirtyPaths, git } from './git.js';
import { playingDry } from './plan-dry.js';
import { ON_WRITE_TIMEOUT_MS, failureMessage } from './plan-onwrite.js';
import type { Plan } from './plan.js';

/** Les chemins dérivés du plan qu'un projet déclare, relatifs à la racine du dépôt : `plan.files`, les sorties de `plan.onWrite`, `plan.generated` (dossiers compris). */
const derivedPaths = (plan: Plan): string[] => [...new Set([...plan.files, ...plan.produced, ...(plan.settings.generated ?? [])])];

/** Les fichiers dérivés du plan que git voit modifiés ou non suivis, un par un (un dossier de `plan.generated` donne ses fichiers). */
export function dirtyDerived(root: string, plan: Plan): string[] {
  const paths = derivedPaths(plan);
  if (paths.length === 0) return [];
  const out = git(root, ['-c', 'core.quotepath=off', 'status', '--porcelain', '-z', '-uall', '--no-renames', '--', ...paths]);
  return out.split('\0').filter((l) => l.length > 3).map((l) => l.slice(3)).sort();
}

/** Rejoue `plan.regenerate` à la racine du dépôt (rien sans la clé ni pendant un jeu à blanc) : null s'il a réussi, sinon la ligne de l'échec. */
function regenerateDerived(root: string, plan: Plan): string | null {
  const command = plan.settings.regenerate;
  if (!command || playingDry()) return null;
  const r = spawnSync('sh', ['-c', command], { cwd: root, encoding: 'utf8', timeout: ON_WRITE_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  return !r.error && r.status === 0 ? null : failureMessage(command, r, ON_WRITE_TIMEOUT_MS, 'plan.regenerate');
}

/**
 * Après une écriture du plan par cadence (hors raf) : `plan.regenerate` rejoué (un échec est dit sur `err`, jamais levé), puis ce qui part avec le plan :
 * les fichiers de `held` (le plan, son archive) que git voit modifiés et les fichiers dérivés modifiés.
 */
export function planWithDerived(root: string, plan: Plan, held: string[], err: (line: string) => void): string[] {
  const failed = regenerateDerived(root, plan);
  if (failed) err(`${failed} — fichiers dérivés du plan laissés tels quels, à régénérer avant le commit du plan`);
  return [...new Set([...dirtyPaths(root, held), ...dirtyDerived(root, plan)])];
}

const quote = (t: string) => (/^[\w./-]+$/.test(t) ? t : `'${t.replaceAll("'", "'\\''")}'`);
/** La commande qui commite `paths` (le plan et ses fichiers dérivés) et eux seuls, au message `message`. */
export function commitCommand(paths: string[], message: string): string {
  const list = paths.map(quote).join(' ');
  return `git add -- ${list} && git commit -m ${quote(message)} -- ${list}`;
}
