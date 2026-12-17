// `cadence lead tour --json --panneau` (L1164, D-65, D-72) : le tableau que lit le panneau des lots de cadence-hud, et lui seul.
//
// Mesuré le 16-12 sur quatre copies de ce dépôt (7 400 commits) : le tour complet prend 28 s, dont 24 s dans la dérive (`audit`, celle de `raf check` :
// rapprochement des commits sur la fenêtre du plan, portes de revue, docs.sync), 1,2 s dans le conseil de revue et 1,3 s dans les tirables libres.
// Le panneau ne lit aucun de ces champs (parseLotsBoard : project, error, progress, doing, closed, unpublished, lots) ; sur la machine du lead,
// 32 s sur seize projets, il coupait à 20 s et n'affichait plus rien. Cette ligne ne calcule que ce qu'il lit : le plan, les lots en cours et la
// publication en attente — sans cache, donc rien de périmé à invalider.
import { basename } from 'node:path';
import type { Day } from '../dates.js';
import { gitRoot } from '../git.js';
import { nextUp } from '../plan/audit.js';
import { planLoader } from '../plan/plan-config.js';
import { startedElsewhere, withStarted } from '../plan/started-elsewhere.js';
import { cadenceHome } from '../registre/registry.js';
import { unpublishedField } from '../release/unpublished.js';
import { planFacts, tourProjects, type TourRow } from './lead.js';

/** Une ligne du panneau : les champs de la ligne du tour que lit cadence-hud ; `doing` sans compte de commits ni silence (le panneau n'en lit que l'id). */
type PanelRow = Pick<TourRow, 'project' | 'error' | 'progress' | 'lots' | 'closed' | 'unpublished' | 'paused'> & { doing: { id: string }[] };

const NONE = { done: 0, doing: 0, todo: 0, added7: 0 };

/** La ligne d'un projet pour le panneau ; un projet illisible donne sa ligne d'erreur (première ligne du message), comme dans le tour. */
function panelRow(dir: string, today: Day, name = basename(dir)): PanelRow {
  try {
    const root = gitRoot(dir) ?? dir;
    const plan = planLoader(root)();
    const lots = plan.lots();
    // comme le tour : un lot que sert un cadence run vivant est en cours
    const { doing } = nextUp(withStarted(lots, startedElsewhere(root, cadenceHome())), today);
    return { project: name, doing: doing.map((l) => ({ id: l.id })), ...planFacts(lots, today), ...unpublishedField(plan, root, today) };
  } catch (e) {
    return { project: name, error: (e instanceof Error ? e.message : String(e)).split('\n')[0]!, doing: [], progress: NONE };
  }
}

/** Les lignes du panneau, dans l'ordre du tour (tourProjects), précédées d'une ligne `cadence.yaml` par erreur du cadence.yaml du dossier. */
export function leadPanelRows(parent: string, today: Day, depth?: number): PanelRow[] {
  const { errors, projects } = tourProjects(parent, depth);
  return [
    ...errors.map((error): PanelRow => ({ project: 'cadence.yaml', error, doing: [], progress: NONE })),
    // L1117 : un projet en pause dans priority: le dit au panneau (avant, seul son repli le montrait, et rien ne l'empêchait d'être tiré)
    ...projects.map((p) => ({ ...panelRow(p.dir, today, p.name), ...(p.paused ? { paused: true as const } : {}) })),
  ];
}
