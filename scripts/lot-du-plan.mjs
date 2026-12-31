// Le lot qu'un run nomme (`--lot L12`, `--lot L12/t1`) dans le plan : une seule règle pour la salle des machines (src/salle/salle-tranche.ts), l'escalade
// vers Fable (v2/src/run/escalade.ts, L1132) et la clôture d'un run (L1242). Avant L1132, l'escalade cherchait
// l'id entier : « revues non comptées : lot L1126/t1 absent du plan » (vécu 10-12). JavaScript sans dépendance, comme scripts/revue-cle.mjs : src et v2
// l'importent hors de leur rootDir ; sa déclaration est lot-du-plan.d.mts.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAF = fileURLToPath(new URL('../bin/raf.js', import.meta.url));

/**
 * Le lot et la tâche d'un id : l'id entier quand c'est un lot du plan (un id de lot peut porter une barre : « Q4/admin-6 », revue L1232), sinon ce
 * qui précède la dernière barre est le lot et ce qui suit sa tâche (« L1126/t2 », « Q4/admin-6/t1 »). Rien ne correspond : undefined.
 * `lire(id)` : le lot de cet id, ou undefined.
 */
export function lotEtTache(lire, id) {
  const entier = lire(id);
  if (entier) return { lot: entier };
  const i = id.lastIndexOf('/'), lot = i > 0 ? lire(id.slice(0, i)) : undefined;
  const tache = lot?.tasks?.find((t) => t.id === id.slice(i + 1));
  return lot && tache ? { lot, tache } : undefined;
}

/** Ce que le plan clôt de l'id d'un run (« lot L1126 clos au plan », « tâche L1126/t1 close au plan »), ou null : ouvert, abandonné, ou absent du plan. */
export function closAuPlan(lire, id) {
  const t = lotEtTache(lire, id);
  if (t?.lot.status === 'done') return `lot ${t.lot.id} clos au plan`;
  return t?.tache?.status === 'done' ? `tâche ${id} close au plan` : null;
}

/** Les lots du plan du dépôt, lus par raf (`raf list --json`, lots archivés compris) ; `erreur` : pourquoi le plan ne s'est pas lu. */
export function lireLots(repo, raf = RAF) {
  const r = spawnSync(process.execPath, [raf, 'list', '--json'], { cwd: repo, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 << 20 });
  if (r.status !== 0) return { lots: [], erreur: `${r.stderr ?? ''}`.trim().split('\n').at(-1) || r.error?.message || `code ${r.status ?? r.signal}` };
  try { return { lots: JSON.parse(r.stdout) }; } catch (err) { return { lots: [], erreur: `sortie illisible (${err.message})` }; }
}

/** closAuPlan sur le plan du dépôt (lireLots) ; plan illisible : null, on ne sait pas que le lot est clos. */
export function lotClosAuPlan(repo, id, raf = RAF) {
  if (!id) return null;
  const lu = lireLots(repo, raf), lots = new Map(lu.lots.map((l) => [l.id, l]));
  return lu.erreur ? null : closAuPlan((x) => lots.get(x), id);
}
