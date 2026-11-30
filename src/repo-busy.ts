import { join } from 'node:path';
import { activeLock, REPO_LOCK, type OLock } from './orchestrate/lock.js';
import { sharedStateDir } from './state.js';
import { heldRefusal, localLotOf } from './local-task.js';
import { RafError } from './plan.js';

// Ce que `raf move`, `deliver`, `spec green`, `spec reseal` et `cadence suivant` lisent du verrou du dépôt : une tâche locale du lead (L519) qui le tient.
// L853 (retrait des vagues R4) : depuis L850 aucune vague ne tourne plus ; les gardes qui lisaient la vague vivante (lots ouverts, arbre principal tenu,
// intégration en cours) sont retirées, seule reste la tâche locale, seule à poser encore ce verrou.

/**
 * La tâche locale du lead (`cadence local start`, L519) qui tient le verrou du dépôt, ou null si le dépôt est libre. Avec `refusing` (le nom de la commande),
 * elle refuse la commande d'un `RafError` qui la nomme et dit comment la finir : `deliver`, `raf move`, `spec reseal` et `spec green`.
 */
export function localHolding(root: string, refusing?: string): OLock | null {
  const held = activeLock(join(sharedStateDir(root), REPO_LOCK));
  if (!held || localLotOf(held.wave) === null) return null;
  if (refusing) throw new RafError(`${refusing} : ${heldRefusal(root, held)}`);
  return held;
}
