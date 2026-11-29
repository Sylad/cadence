// L910 (issue 74 du compte pro) : une entrée du registre des demandes créée ou modifiée en jouant le plan en attente est commitée tout de suite. Laissée
// non suivie, D-<n>.json bloquait l'avance rapide du run suivant qui intègre son propre registre (vécu 2.0.18 et 13-11) ; le lead l'oubliait.
// L894 : appelé après chaque écriture jouée (un commit par écriture), il dit aussi si le commit a échoué, pour arrêter l'application là.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitPaths, git } from '../git.js';
import { PLAN_ACTIONS, planCommitMessage } from '../plan-commit.js';

const REGISTRY = '.cadence/demandes';

/** Les fichiers du registre que git voit modifiés ou non suivis, avec leur contenu ; null hors d'un dépôt git. */
export function registryDirt(root: string): Map<string, string> | null {
  let out: string;
  try {
    // Pas tryGit : il retire les blancs, dont celui qui ouvre « ␠M chemin » et décale le chemin.
    out = git(root, ['-c', 'core.quotepath=off', 'status', '--porcelain', '-z', '-uall', '--no-renames', '--', REGISTRY]);
  } catch {
    return null;
  }
  const files = out.split('\0').filter((l) => l.length > 3).map((l) => l.slice(3));
  return new Map(files.map((f) => [f, existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : '']));
}

/**
 * Commite les fichiers du registre que l'application de l'attente a écrits (`before` : l'état d'avant). Un fichier que le lead avait déjà modifié sans le
 * commiter n'est pas emporté : il est dit, à commiter avec ses modifications. Un commit refusé (hook du projet) est dit, jamais levé. Rend les lignes,
 * et `failed` quand le commit a été refusé.
 */
export function commitRegistryWrites(root: string, before: Map<string, string> | null, template: string | undefined): { lines: string[]; failed: boolean } {
  const after = registryDirt(root);
  if (!before || !after) return { lines: [], failed: false };
  const written = [...after].filter(([f, content]) => before.get(f) !== content).map(([f]) => f).sort();
  const mine = written.filter((f) => !before.has(f)), theirs = written.filter((f) => before.has(f));
  const lines = theirs.length ? [`registre : ${theirs.join(', ')} avai${theirs.length > 1 ? 'ent' : 't'} déjà des modifications non commitées : écrit, à commiter avec elles`] : [];
  if (!mine.length) return { lines, failed: false };
  const ids = mine.map((f) => f.slice(REGISTRY.length + 1).replace(/\.json$/, ''));
  try {
    const sha = commitPaths(root, mine, planCommitMessage(template, { lot: ids.join(', '), action: PLAN_ACTIONS.registryApplied }));
    return { lines: [...lines, `registre des demandes commité ${sha} : ${ids.join(', ')}`], failed: false };
  } catch (e) {
    return { lines: [...lines, `registre des demandes non commité (${(e as Error).message}) : ${mine.join(', ')} à commiter`], failed: true };
  }
}
