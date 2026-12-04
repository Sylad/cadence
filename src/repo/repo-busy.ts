import { join } from 'node:path';
import { activeLock, REPO_LOCK, type OLock } from '../porte/lock.js';
import { sharedStateDir } from '../session/state.js';
import { heldRefusal, localLotOf } from './local-task.js';
import { RafError } from '../plan/plan.js';

// Ce que `raf move`, `deliver`, `spec green`, `spec reseal` et `cadence suivant` lisent du verrou du dépôt : une tâche locale du lead qui le tient.
// La tâche locale du lead est la seule à poser encore ce verrou.

/**
 * La tâche locale du lead (`cadence local start`) qui tient le verrou du dépôt, ou null si le dépôt est libre. Avec `refusing` (le nom de la commande),
 * elle refuse la commande d'un `RafError` qui la nomme et dit comment la finir : `deliver`, `raf move`, `spec reseal` et `spec green`.
 */
export function localHolding(root: string, refusing?: string): OLock | null {
  const held = activeLock(join(sharedStateDir(root), REPO_LOCK));
  if (!held || localLotOf(held.wave) === null) return null;
  if (refusing) throw new RafError(`${refusing} : ${heldRefusal(root, held)}`);
  return held;
}
