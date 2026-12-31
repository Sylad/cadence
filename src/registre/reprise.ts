// L1139 : `cadence run --reponse` et `--clore` cherchent l'état d'un run à côté du dossier d'où ils sont lancés, sous le nom de ce dossier (fichierRun,
// v2/src/run/run.ts). Un run nommé par son dépôt mais lancé d'un worktree se reprend donc du worktree : la commande conseillée le dit.
import { existsSync } from 'node:fs';
import { shellQuote } from '../deliver/deliver-tete.js';
import { realPath } from './registry.js';

/**
 * `commande` telle qu'elle marche pour ce run : nue quand il est lancé de son dépôt ; sinon depuis son worktree, recréé d'abord s'il a été retiré
 * (`-f` : git peut encore l'avoir en liste).
 */
export function depuisSonDossier(run: { repo: string; depot: string }, commande: string): string {
  if (realPath(run.repo) === realPath(run.depot)) return commande;
  const dossier = shellQuote(run.repo);
  const refaire = existsSync(run.repo) ? '' : `git -C ${shellQuote(run.depot)} worktree add -f --detach ${dossier} && `;
  return `${refaire}cd ${dossier} && ${commande}`;
}
