import { relative } from 'node:path';
import { commitPaths } from '../git.js';
import { PLAN_ACTIONS, planCommitMessage } from '../plan/plan-commit.js';
import { alreadyDirtyState, commitCommand, committedState, dirtyBefore, planWithDerived } from '../plan/plan-derived.js';
import { undeliveredPass } from '../plan/recurring.js';
import type { DeliveredCtx } from './deliver.js';

/**
 * Livré ≠ terminé : les lots terminés cités par les commits de la livraison reçoivent `delivered: { date, sha }` (et l'état
 * `plan.deliveredState`), le plan est commité avec les fichiers d'archive modifiés et ses fichiers dérivés (`plan.onWrite`, `plan.files`,
 * `plan.generated`, après `plan.regenerate`). `ids` : les lots cités
 * (lot ou sous-tâche) par la plage de la livraison ; le plan est relu ici, le script du projet a pu fermer des lots depuis le départ.
 * Un lot récurrent dont un passage est clos garde cette livraison en note datée et dans `passed:` (L1290).
 * Un autre lot ouvert, un lot déjà livré, ou dont `plan.transitions` refuse l'état livré n'est pas marqué. Plan en lecture seule : rien n'est écrit.
 * Une erreur n'en est pas une pour la livraison, déjà faite : elle est dite, jamais levée. Le plan ou ces fichiers déjà modifiés avant
 * l'écriture (le lead y a des modifications que ce commit emporterait, y compris un fichier sous `plan.generated`) : marqué, non commité, le message nomme
 * ces fichiers et dit la commande qui le commite avec ses dérivés. Commité : la ligne nomme les dérivés qui partent avec le plan.
 */
export function markDelivered(ctx: DeliveredCtx, ids: string[], sha: string): void {
  if (!ctx.plan || ctx.plan.readonly || ids.length === 0) return;
  try {
    const plan = ctx.plan.reloaded();
    const wanted = new Set(ids);
    const pending = plan.lots().filter((l) => wanted.has(l.id) && ((l.status === 'done' && !l.delivered) || undeliveredPass(l))).map((l) => l.id);
    const marked = pending.filter((id) => {
      const refused = plan.markDelivered(id, { date: ctx.today, sha });
      if (refused) ctx.err(`deliver : ${id} non marqué livré : ${refused}`);
      return !refused;
    });
    if (marked.length === 0) return;
    // Comme toute écriture du plan, delivered: attend que la porte (ou le run qui touche le plan) rende le dépôt.
    const deferred = ctx.deferMark?.(marked, sha);
    if (deferred) {
      ctx.out(`lots livrés : ${marked.join(', ')} — delivered: ${deferred}`);
      return;
    }
    const held = [...new Set([...plan.holdingFiles(marked), plan.path])].map((f) => relative(ctx.root, f));
    const before = dirtyBefore(ctx.root, plan, held); // un journal de plan.files, un fichier sous plan.generated peuvent porter des modifications du lead
    plan.save();
    // plan.regenerate rejoué, les fichiers dérivés modifiés (plan.files, plan.onWrite, plan.generated) partent avec le plan ou sont dans la commande proposée
    const files = planWithDerived(ctx.root, plan, held, (l) => ctx.err(`deliver : ${l}`));
    const message = planCommitMessage(ctx.planCommit, { lot: marked.join(', '), action: PLAN_ACTIONS.delivered });
    let state: string;
    if (before.length) state = alreadyDirtyState(before, files, message);
    else {
      try {
        state = committedState(commitPaths(ctx.root, files, message), files, held);
      } catch (e) {
        ctx.err(`deliver : lots livrés non marqués : commit du plan refusé (${(e as Error).message}) — delivered: écrit dans le plan, à commiter : ${commitCommand(files, message)}`);
        return;
      }
    }
    ctx.out(`lots marqués livrés : ${marked.join(', ')} — delivered: ${ctx.today} ${sha.slice(0, 7)} (${state})`);
  } catch (e) {
    ctx.err(`deliver : lots livrés non marqués : ${(e as Error).message}`);
  }
}
