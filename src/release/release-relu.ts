/**
 * Revue L1106 : entre la lecture des fichiers de version (plan) et leur écriture, la commande rejoue la CI dans un clone (plusieurs minutes). Un
 * fragment corrigé, retiré ou ajouté, un CHANGELOG ou un package.json changé pendant ce temps : la commande écrirait l'ancien texte et retirerait
 * la correction (un fragment assemblé est supprimé). Ici, les textes lus sont gardés, et relus juste avant d'écrire : un changement refuse la
 * release avant tout écrit, la correction gardée.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fragmentFiles } from '../news/changelog-fragments.js';
import { RafError } from '../plan/plan.js';

/** Ce que la commande a lu : le texte de chaque fichier qu'elle écrit ou retire (null : absent), et la liste des fragments en attente. */
export interface Lectures { textes: Map<string, string | null>; fragments: string[] }

const lire = (root: string, file: string): string | null => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : null);

/** Lit maintenant les `files` (ceux que le commit de version écrit ou retire) et la liste des fragments. */
export function lectures(root: string, files: string[]): Lectures {
  return { textes: new Map(files.map((f) => [f, lire(root, f)])), fragments: fragmentFiles(root) };
}

/** Les fichiers qui ont changé depuis `avant`, chacun nommé (« (retiré) », « (ajouté) » quand il l'est) ; vide quand rien n'a changé. */
function changesDepuis(root: string, avant: Lectures): string[] {
  const changes: string[] = [];
  for (const [f, texte] of avant.textes) {
    const maintenant = lire(root, f);
    if (maintenant === texte) continue;
    changes.push(maintenant === null ? `${f} (retiré)` : texte === null ? `${f} (ajouté)` : f);
  }
  const connus = new Set(avant.fragments);
  for (const f of fragmentFiles(root)) if (!connus.has(f) && !avant.textes.has(f)) changes.push(`${f} (ajouté)`);
  return changes;
}

/** Refuse, avant tout écrit, quand un fichier lu par la commande a changé depuis (`changesDepuis`) ; un --dry-run n'écrit rien, il ne refuse pas. */
export function refusSiChange(root: string, avant: Lectures, dryRun: boolean): void {
  if (dryRun) return;
  const changes = changesDepuis(root, avant);
  if (changes.length === 0) return;
  throw new RafError(`release : changés pendant la commande, après leur lecture : ${changes.join(', ')} — rien n'est écrit (la CI rejouée a lu le texte d'avant) ; `
    + 'commiter la correction, puis relancer la commande');
}
