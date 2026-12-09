// Les fichiers dérivés du plan (sa copie publiée, les Nouveautés) suivent le plan partout où cadence le commite ou propose de le commiter :
// sinon, après `cadence deliver`, le plan marqué livré laisse frontend/public/plan-data/plan.json et frontend/public/nouveautes-data/*.json
// périmés, le commit de plan du lead les oublie et sa porte rougit.
import { rejouer } from '../../scripts/derives-du-plan.mjs';
import { dirtyPaths, git } from '../git.js';
import { playingDry } from './plan-dry.js';
import type { Plan } from './plan.js';

/**
 * Les chemins dérivés du plan qu'un projet déclare, relatifs à la racine du dépôt : `plan.files`, les sorties de
 * `plan.onWrite`, `plan.generated` (dossiers compris).
 */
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
  const failed = rejouer(root, command);
  return failed ? `plan.regenerate en échec (${failed})` : null;
}

/** raf rejoue `plan.regenerate` après chacune de ses écritures (L991), armé par son CLI : la racine du dépôt et la sortie d'erreur. */
let rafWrite: { root: string; err: (line: string) => void } | null = null;
/** Ce qu'a donné le dernier `plan.regenerate` rejoué par raf dans ce processus : null s'il n'a pas été rejoué. */
let rafRegenerated: 'ok' | 'failed' | null = null;

/**
 * Arme (ou désarme, `null`) le rejeu de `plan.regenerate` après chaque `save()` du plan, pour une commande de raf qui l'écrit. Vécu 01-12
 * ol-companion : `raf add` puis `raf public L276` laissaient plan.json (déclaré dans `plan.files`) périmé, la porte rougit deux fois.
 */
export function regenerateOnSave(on: { root: string; err: (line: string) => void } | null): void {
  rafWrite = on;
  rafRegenerated = null;
}

/** Après un `save()` du plan : `plan.regenerate` rejoué quand raf l'a armé ; un échec est dit, jamais levé (le plan reste écrit). */
export function regenerateAfterSave(plan: Plan): void {
  if (!rafWrite || !plan.settings.regenerate || playingDry()) return;
  const failed = regenerateDerived(rafWrite.root, plan);
  rafRegenerated = failed ? 'failed' : 'ok';
  if (failed) rafWrite.err(`raf: ${failed} — plan écrit, fichiers dérivés du plan laissés tels quels, à régénérer avant le commit du plan`);
}

/** Ce qu'a donné le rejeu de `plan.regenerate` par raf dans cette commande (null : pas rejoué). */
export const regeneratedOnSave = (): 'ok' | 'failed' | null => rafRegenerated;

/**
 * Après une écriture du plan par cadence (hors raf) : `plan.regenerate` rejoué (un échec est dit sur `err`, jamais levé), puis ce qui part avec le plan :
 * les fichiers de `held` (le plan, son archive) que git voit modifiés et les fichiers dérivés modifiés.
 */
export function planWithDerived(root: string, plan: Plan, held: string[], err: (line: string) => void): string[] {
  const failed = regenerateDerived(root, plan);
  if (failed) err(`${failed} — fichiers dérivés du plan laissés tels quels, à régénérer avant le commit du plan`);
  return [...new Set([...dirtyPaths(root, held), ...dirtyDerived(root, plan)])];
}

/**
 * Ce que git voit déjà modifié ou non suivi avant que cadence écrive le plan, parmi le plan et ses fichiers tenus
 * (`held`) et tous ses dérivés (`plan.files`, `plan.onWrite`, chaque fichier sous un dossier de `plan.generated`) : des
 * modifications du lead, qu'un commit de cadence emporterait sans les nommer.
 */
export function dirtyBefore(root: string, plan: Plan, held: string[]): string[] {
  return [...new Set([...dirtyPaths(root, [...held, ...plan.files, ...plan.produced]), ...dirtyDerived(root, plan)])].sort();
}

/** L'état d'un commit de plan fait par cadence : son sha, puis les fichiers autres que le plan (`held`) qui partent avec lui, nommés. */
export function committedState(sha: string, files: string[], held: string[]): string {
  const others = files.filter((f) => !held.includes(f));
  return `plan commité ${sha}${others.length ? ` avec ${others.join(', ')}` : ''}`;
}

/** L'état quand le plan ou un dérivé était déjà modifié (`before`) : rien de commité, les fichiers du lead nommés, la commande qui commite le tout. */
export function alreadyDirtyState(before: string[], files: string[], message: string): string {
  return `plan déjà modifié avant la livraison, non commité : à commiter avec vos modifications (${before.join(', ')}) — ${commitCommand([...new Set([...files, ...before])].sort(), message)}`;
}

const quote = (t: string) => (/^[\w./-]+$/.test(t) ? t : `'${t.replaceAll("'", "'\\''")}'`);
/** La commande qui commite `paths` (le plan et ses fichiers dérivés) et eux seuls, au message `message`. */
export function commitCommand(paths: string[], message: string): string {
  const list = paths.map(quote).join(' ');
  return `git add -- ${list} && git commit -m ${quote(message)} -- ${list}`;
}
