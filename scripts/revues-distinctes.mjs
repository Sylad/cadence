// Les revues non conformes distinctes d'un lot, pour l'escalade vers Fable de cadence run (v2/src/run/escalade.ts, L726, L748, L874, L1140).
// L1140 (revue r1) : la clé d'une revue est celle du plan (scripts/revue-cle.mjs) ; avant, l'escalade avait la sienne et comptait pour une deux revues
// que le plan gardait. JavaScript sans dépendance de src/, comme scripts/runs-du-lot.mjs : v2 l'importe hors de son rootDir.
import { cleRevue, memeCle, nonConforme } from './revue-cle.mjs';

/**
 * Une revue est la clé du plan : la revue auto qu'elle cite, sinon le commit revu et ses voisins (une revue en attente, datée de sa mise en attente,
 * peut être appliquée au plan le lendemain ; son commit, figé à la mise en attente, ne change pas), sinon son jour et son texte. Une revue UX y ajoute
 * l'état qu'elle a regardé, le dernier run intégré avant le run qui la voit (`ancre`, revue L874) — deux « non conforme » identiques du même jour
 * séparés par un run intégré sont deux revues.
 */
const cle = (r, ancre) => (r.ux ? `ux|${ancre}|${cleRevue(r)}` : cleRevue(r));
/** Le début du dernier run intégré du lot lancé avant `avant` (tous sans `avant`) ; '' sans run intégré. */
const ancre = (runs, avant) =>
  runs.filter((r) => r.etat === 'integre' && (avant === undefined || (r.debut ?? '') < avant)).map((r) => r.debut ?? '').sort().at(-1) ?? '';
/** Les revues qu'un run a vues au lancement : de code et UX. */
const vues = (r) => [r.revue, r.revue_ux && { ...r.revue_ux, ux: true }].filter((x) => !!x);

/**
 * Les revues non conformes distinctes du lot : celles qu'ont vues les runs précédents, plus `precedentes` (les non conformes remplacées que le plan
 * garde) et `revue` (celles du plan et du plan en attente au lancement). Une revue remplacée qu'un run a vue porte sur l'état que ce run a vu, pas sur
 * l'état d'aujourd'hui : elle prend l'ancre de ce run.
 */
export function revuesNonConformes(runs, revue, precedentes = []) {
  const maintenant = ancre(runs), vuesRuns = runs.flatMap((x) => vues(x).map((r) => ({ r, a: ancre(runs, x.debut ?? '') })));
  const ancreVue = (r) => vuesRuns.find((v) => memeCle(cleRevue(v.r), cleRevue(r)))?.a;
  const toutes = [...vuesRuns.map(({ r, a }) => [cle(r, a), r]),
    ...precedentes.map((r) => [cle(r, ancreVue(r) ?? maintenant), r]),
    ...[revue ?? []].flat().map((r) => [cle(r, maintenant), r])].filter(([, r]) => nonConforme(r.verdict));
  // la même revue lue deux fois (memeCle) compte une fois, sous sa dernière forme et à sa première place
  const distinctes = [];
  for (const [k, r] of toutes) {
    const deja = distinctes.find((d) => memeCle(d.k, k));
    if (deja) deja.r = r;
    else distinctes.push({ k, r });
  }
  return distinctes.map((d) => d.r);
}

/**
 * Le run corrige après revue si la revue non conforme du plan est postérieure au dernier run intégré du lot, c'est-à-dire qu'aucun run
 * lancé jusqu'à lui ne l'a vue. Un lot livré en plusieurs runs sans revue, ou relancé sur une revue déjà traitée, n'est pas une correction.
 */
export function revueApresIntegre(runs, revue) {
  const integre = runs.filter((r) => r.etat === 'integre').map((r) => r.debut ?? '').sort().at(-1);
  if (!revue || integre === undefined) return false;
  const c = cle(revue, ancre(runs));
  return !runs.some((r) => (r.debut ?? '') <= integre && vues(r).some((v) => memeCle(cle(v, ancre(runs, r.debut ?? '')), c)));
}
