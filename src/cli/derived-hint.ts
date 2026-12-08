// Après une écriture de raf qui ne dit pas d'elle-même la commande de commit du plan (`start`, `todo`, `drop`, `add`, `note`…), la dire
// quand un fichier dérivé du plan est modifié (L939) : le lead commite sinon le plan seul et la copie publiée part périmée.
import { printDerivedPlanCommit } from '../plan/plan-uncommitted.js';
import { pendingAction } from './attente-commit.js';
import type { PlanSettings } from '../plan/plan.js';
import type { Ctx } from './context.js';

/** Les écritures du plan sans ligne « à commiter » à elles (`done`, `archive`, `ux`, `review` et `plan` impriment déjà la leur). */
const WRITES = new Set(['add', 'start', 'drop', 'todo', 'note', 'title', 'uses', 'move', 'public', 'apres', 'screen', 'estimate', 'visible']);

/** Joue `cmd`, puis, pour une écriture de `WRITES` réussie, la commande qui commite le plan avec ses dérivés modifiés. */
export function withDerivedHint(c: Ctx, cmd: (c: Ctx) => number | Promise<number>): number | Promise<number> {
  if (!WRITES.has(c.command)) return cmd(c);
  const said: string[] = [];
  const code = cmd({ ...c, io: { ...c.io, out: (line: string) => { said.push(line); c.io.out(line); } } });
  if (code !== 0) return code;
  // `raf add` dit l'id créé ; les autres écritures visent le lot de leur premier argument.
  const lot = c.command === 'add' ? said[0] : c.rest[0];
  if (lot) printDerivedPlanCommit(c.io.out, c.loadPlan(), c.root, lot, c.planConfig?.commit, pendingAction(c.command));
  return code;
}

/**
 * Après `cadence news new` : l'entrée n'est qu'un squelette, la régénérer tout de suite publierait « Ce qui change pour l'utilisateur. » ;
 * dire plutôt, quand le projet publie ses Nouveautés (`plan.generated`, `plan.onWrite.files`), ce qui doit partir avec elle et la commande
 * qui le régénère (`plan.regenerate`). Le pre-commit refuse l'entrée commitée sans (L939, codex L113 le 27-11).
 */
export function sayNewsDerived(settings: PlanSettings, out: (line: string) => void): void {
  const derived = [...new Set([...(settings.onWrite?.files ?? []), ...(settings.generated ?? [])])];
  if (derived.length === 0) return;
  const how = settings.regenerate ? `régénérer (${settings.regenerate}) puis ` : 'régénérer (aucune commande : déclarer plan.regenerate) puis ';
  out(`l'entrée écrite, avant son commit : ${how}commiter avec elle ${derived.join(', ')}`);
}
