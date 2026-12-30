// Le lot qu'un run nomme (`--lot L12`, `--lot L12/t1`) dans le plan : une seule règle pour la salle des machines (src/salle/salle-tranche.ts) et l'escalade
// vers Fable (v2/src/run/escalade.ts, L1132). Avant L1132, l'escalade cherchait
// l'id entier : « revues non comptées : lot L1126/t1 absent du plan » (vécu 10-12). JavaScript sans dépendance, comme scripts/revue-cle.mjs : src et v2
// l'importent hors de leur rootDir ; sa déclaration est lot-du-plan.d.mts.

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
