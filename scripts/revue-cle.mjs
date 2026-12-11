// L1140 (revue r1) : ce qui fait d'un verdict une revue distincte, et ce qu'il dit — une seule règle pour le plan (src/plan/verdict.ts, prior_reviews,
// prior_ux) et pour l'escalade vers Fable de cadence run (v2/src/run/escalade.ts). Avant, chacun avait la sienne : le plan gardait deux revues que
// l'escalade comptait pour une (UX au même texte deux jours de suite, revue sans commit au même jour et aux textes différents).
// JavaScript sans dépendance, comme scripts/options-raf.mjs : src et v2 l'importent hors de leur rootDir.

/** Le verdict COMMENCE par « non conforme » / « not compliant » (ponctuation et guillemets d'ouverture admis ; « conforme » plus loin ne compte pas). */
export const nonConforme = (texte) => /^[^\p{L}\p{N}]*(?:non[\s-]*conforme|not\s+compliant|non[\s-]*compliant)/iu.test(texte);
/** Le verdict COMMENCE par « conforme » / « compliant » (« conforme après 1 correction » compris) ; « indécis : … » n'est ni l'un ni l'autre. */
export const conforme = (texte) => /^[^\p{L}\p{N}]*(?:conforme|compliant)/iu.test(texte);

/** Le sha (7 premiers caractères : un sha court de git ou de 8 se reconnaît) de la revue automatique qu'un verdict cite (« revue auto b5629dd9 », « revue auto r2 51d98f63 »), ou null. */
export function shaRevueAuto(texte) {
  const m = /revue auto (?:r\d+ )?([0-9a-f]{7,40})\b/i.exec(texte);
  return m ? m[1].slice(0, 7).toLowerCase() : null;
}

/**
 * La clé d'une revue : deux verdicts de même clé sont la même revue (réécrite, précisée, rejouée). Dans l'ordre :
 * - le verdict cite une revue automatique (`revue auto <sha>`) : ce sha — la revue que le moteur a déposée en fichier et celle que raf review a reportée
 *   sur main (autre commit) sont une seule revue ;
 * - le commit relu, avec le sha de chaque dépôt voisin (`repos`) : deux revues d'un lot multidépôt au même commit principal et à des voisins différents
 *   sont deux revues ; un verdict précisé sur le même commit, la même ;
 * - sans commit (revue UX, lot sans commit) : le jour et le texte.
 */
export function cleRevue(r) {
  const auto = shaRevueAuto(r.verdict);
  if (auto) return `auto|${auto}`;
  if (typeof r.commit === 'string' && r.commit) {
    const voisins = r.repos && typeof r.repos === 'object' ? Object.entries(r.repos).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : [];
    return `@${r.commit}${voisins.length ? `+${JSON.stringify(voisins)}` : ''}`;
  }
  return `${r.date}|${String(r.verdict).trim()}`;
}

/** La dernière revue d'une séquence (dans l'ordre) et les non conformes qu'elle remplace : seule une revue conforme remet à zéro, comme au plan
 * (« indécis : … » ne remet rien). */
export function chaine(toutes) {
  const depuis = toutes.slice(toutes.reduce((k, r, i) => (conforme(r.verdict) ? i : k), -1) + 1, -1);
  return { derniere: toutes.at(-1), precedentes: depuis.filter((r) => nonConforme(r.verdict)) };
}
