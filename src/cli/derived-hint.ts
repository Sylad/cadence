// Après une écriture de raf qui ne dit pas d'elle-même la commande de commit du plan (`start`, `todo`, `drop`, `add`, `note`…), la dire
// quand un fichier dérivé du plan est modifié (L939) : le lead commite sinon le plan seul et la copie publiée part périmée.
import { printDerivedPlanCommit } from '../plan/plan-uncommitted.js';
import { pendingAction } from './attente-commit.js';
import { gitRoot } from '../git.js';
import { regenerateOnSave } from '../plan/plan-derived.js';
import { newsDerived, newsPaths } from '../plan/derived-guard.js';
import type { Plan } from '../plan/plan.js';
import type { Ctx } from './context.js';

/** Les écritures du plan sans ligne « à commiter » à elles (`done`, `archive`, `ux`, `review` et `plan` impriment déjà la leur). */
const WRITES = new Set(['add', 'start', 'drop', 'todo', 'note', 'title', 'uses', 'move', 'public', 'apres', 'screen', 'estimate', 'visible', 'maquette']);

/**
 * Les écritures du plan après lesquelles raf rejoue `plan.regenerate` (L991) : `WRITES` et celles qui disent leur propre ligne « à commiter ».
 * Pas `deliver` (il la rejoue lui-même), ni `hook` ni `session` (le pre-commit et la session ne régénèrent rien en passant).
 */
const REGENERATING = new Set([...WRITES, 'done', 'ux', 'review', 'archive', 'plan', 'ignore', 'docs-ok', 'spec', 'config', 'import', 'init']);

/**
 * Joue `cmd` ; pour une écriture du plan, `plan.regenerate` rejoué après chaque `save()` (L991 : la copie publiée suit toute écriture, pas
 * seulement `done`), puis, pour une écriture de `WRITES` réussie, la commande qui commite le plan avec ses dérivés modifiés.
 */
export function withDerivedHint(c: Ctx, cmd: (c: Ctx) => number | Promise<number>): number | Promise<number> {
  if (!REGENERATING.has(c.command)) return cmd(c);
  regenerateOnSave({ root: c.root, err: c.io.err });
  let code: number | Promise<number>;
  try {
    code = hinted(c, cmd);
  } catch (e) {
    regenerateOnSave(null);
    throw e;
  }
  if (typeof code === 'number') {
    regenerateOnSave(null);
    return code;
  }
  return code.finally(() => regenerateOnSave(null));
}

function hinted(c: Ctx, cmd: (c: Ctx) => number | Promise<number>): number | Promise<number> {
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
 * dire plutôt, quand le projet publie ses Nouveautés (un nouveautes.json de `cadence news build`, déclaré ou non, ou `plan.generated` :
 * voir `newsDerived`), ce qui doit partir avec elle et la commande qui le régénère (`plan.regenerate`). Le pre-commit refuse l'entrée
 * commitée sans (L939, codex L113 le 27-11). Le plan.json de `plan.onWrite.files` n'en dérive pas : jamais nommé ici.
 */
export function sayNewsDerived(root: string, plan: Plan, newsDir: string, out: (line: string) => void): void {
  // Dans une session de cadence run, l'entrée va dans le worktree du run (L807) : c'est lui qui la commite, lui qu'on lit.
  const derived = newsPaths(newsDerived(gitRoot(newsDir) ?? root, plan, newsDir));
  if (derived.length === 0) return;
  const settings = plan.settings;
  const how = settings.regenerate ? `régénérer (${settings.regenerate}) puis ` : 'régénérer (aucune commande : déclarer plan.regenerate) puis ';
  out(`l'entrée écrite, avant son commit : ${how}commiter avec elle ${derived.join(', ')}`);
}
