// L1140 (revue r1) : ce qui fait d'un verdict une revue distincte, et ce qu'il dit — une seule règle pour le plan (src/plan/verdict.ts, prior_reviews,
// prior_ux) et pour l'escalade vers Fable de cadence run (v2/src/run/escalade.ts). Avant, chacun avait la sienne : le plan gardait deux revues que
// l'escalade comptait pour une (UX au même texte deux jours de suite, revue sans commit au même jour et aux textes différents).
// JavaScript sans dépendance, comme scripts/options-raf.mjs : src et v2 l'importent hors de leur rootDir.

/** Le verdict COMMENCE par « non conforme » / « not compliant » (ponctuation et guillemets d'ouverture admis ; « conforme » plus loin ne compte pas). */
export const nonConforme = (texte) => /^[^\p{L}\p{N}]*(?:non[\s-]*conforme|not\s+compliant|non[\s-]*compliant)/iu.test(texte);
/** Le verdict COMMENCE par « conforme » / « compliant » (« conforme après 1 correction » compris) ; « indécis : … » n'est ni l'un ni l'autre. */
export const conforme = (texte) => /^[^\p{L}\p{N}]*(?:conforme|compliant)/iu.test(texte);

/** Le sha, tel que cité (7 à 40 caractères, en minuscules), de la revue automatique qu'un verdict cite (« revue auto b5629dd9 », « revue auto r2 51d98f63 »), ou null. */
export function shaRevueAuto(texte) {
  const m = /revue auto (?:r\d+ )?([0-9a-f]{7,40})\b/i.exec(texte);
  return m ? m[1].toLowerCase() : null;
}

/**
 * La clé d'une revue : deux verdicts de même clé (memeCle) sont la même revue (réécrite, précisée, rejouée). Dans l'ordre :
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

/** Une clé de revue automatique, avec ce qui la précède (l'ancre d'une revue UX, scripts/revues-distinctes.mjs) : le sha cité est en fin de clé. */
const AUTO = /^((?:ux\|[^|]*\|)?auto\|)([0-9a-f]+)$/;
/**
 * Deux clés sont la même revue : égales, ou deux revues automatiques dont un sha cité est le début de l'autre (« revue auto 087e420 » tapé court et
 * `sha: 087e4202` du fichier). Revue r2 : la clé ne tronque plus le sha à 7 caractères — abcdef01 et abcdef02, deux commits, étaient une seule revue.
 */
export function memeCle(a, b) {
  if (a === b) return true;
  const x = AUTO.exec(a), y = AUTO.exec(b);
  return !!x && !!y && x[1] === y[1] && (x[2].startsWith(y[2]) || y[2].startsWith(x[2]));
}

/** La revue n'a pour clé que son jour et son texte : ni revue auto citée, ni commit relu. */
const sansCommit = (r) => !shaRevueAuto(r.verdict) && !(typeof r.commit === 'string' && r.commit);
/** `nouveau` a été tapé avant `ancien` : un jour d'avant, ou le même jour à une heure (`time`, HH:MM) strictement antérieure. Sans heure d'un côté,
 * ou à la même minute, rien ne le prouve : il n'est pas en retard. */
const enRetard = (nouveau, ancien) =>
  nouveau.date !== ancien.date ? nouveau.date < ancien.date : !!nouveau.time && !!ancien.time && nouveau.time < ancien.time;

/**
 * Le verdict `nouveau` posé sur un lot dont la revue courante est `ancien` et l'historique `avant` (les revues remplacées, dans l'ordre, conformes
 * comprises) : la règle du plan (src/plan/verdict.ts), rejouée par l'escalade de cadence run sur le plan en attente et la revue auto du fichier.
 * - même revue que la courante : elle la précise, l'historique ne bouge pas ;
 * - verdict conforme qui reprend une revue déjà remplacée (appliqué en retard, rejoué après une coupure) : `perime`, rien ne change — revue r2 :
 *   l'historique garde aussi les conformes remplacées, sans quoi une conforme rejouée après deux non conformes plus récentes les effaçait ;
 *   revue r3 : sans commit ni revue auto citée (raf ux, lot sans commit), la clé — le jour et le texte — ne dit pas l'entrée : « conforme » redit
 *   après une non conforme du même jour est une revue neuve, périmée seulement si elle a été tapée avant la courante (enRetard) ;
 * - sinon la courante rejoint l'historique ; une non conforme de la même revue que `nouveau` (ou qu'une entrée déjà gardée) n'y est qu'une fois.
 */
export function poser(avant, ancien, nouveau) {
  if (!ancien) return { avant, courante: nouveau };
  const k = cleRevue(nouveau), meme = (v, cle) => memeCle(cleRevue(v), cle);
  if (meme(ancien, k)) return { avant, courante: nouveau };
  const reprise = conforme(nouveau.verdict) && avant.some((v) => meme(v, k));
  if (reprise && (!sansCommit(nouveau) || enRetard(nouveau, ancien))) return { perime: true, avant, courante: ancien };
  const garde = [];
  for (const v of [...avant, ancien]) {
    if (!conforme(v.verdict) && (meme(v, k) || garde.some((g) => !conforme(g.verdict) && meme(g, cleRevue(v))))) continue;
    garde.push(v);
  }
  return { avant: garde, courante: nouveau };
}

/** La dernière revue d'une séquence (dans l'ordre) et les non conformes qu'elle remplace : seule une revue conforme remet à zéro, comme au plan
 * (« indécis : … » ne remet rien). */
export function chaine(toutes) {
  const depuis = toutes.slice(toutes.reduce((k, r, i) => (conforme(r.verdict) ? i : k), -1) + 1, -1);
  return { derniere: toutes.at(-1), precedentes: depuis.filter((r) => nonConforme(r.verdict)) };
}
