// L1226 : la ligne « tirables, ressources libres » de `lead tour` et de `lead release` proposait les lots d'un dépôt que `cadence suivant` saute,
// ses runs au plafond (`moteur.parDepot`, 2 sans la clé). Le compte est celui de `cadence suivant` : runs du registre et runs d'ailleurs, une fois chacun.
import { resolve } from 'node:path';
import { lotsDuRun } from '../../scripts/fournee-run.mjs';
import { gitRoot } from '../git.js';
import type { DepotPlein } from '../plan/ready-free.js';
import type { TourEntry } from './lead.js';
import { parDepotDepuis } from './moteur-config.js';
import type { RunsDistants } from './runs-distants.js';
import { pleinTexte, runsDuRegistre, unir } from './suivant-runs.js';

/**
 * Les projets du tour dont le dépôt est plein : ses runs, et les lots prêts qui attendent une place (un lot qu'un de ces runs porte n'attend pas).
 * Seuls les projets à lots libres sont lus, les autres n'ont rien sur la ligne. Une tâche locale ou une porte ne cache pas les runs du dépôt.
 */
export function depotsPleins(parent: string, entries: TourEntry[], home: string, distants: RunsDistants | null): Map<string, DepotPlein> {
  const cap = parDepotDepuis(parent);
  const out = new Map<string, DepotPlein>();
  for (const { dir, row } of entries) {
    if (!dir || !row.free) continue;
    const runs = unir(runsDuRegistre(gitRoot(dir) ?? resolve(dir), home), distants?.ailleurs.get(row.project) ?? []);
    const raison = pleinTexte(runs, cap);
    if (!raison) continue;
    const portes = new Set(runs.flatMap((r) => lotsDuRun(r)));
    out.set(row.project, { raison, attendent: row.free.filter((l) => !portes.has(l.id)).length });
  }
  return out;
}
