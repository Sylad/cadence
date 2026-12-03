// L1050 : une erreur d'API passagère (« API Error: No response from API (waited 3m, then 10m on the retry) ») ne rend plus un cadence run en échec du premier
// coup : la même session est reprise (--resume) après une attente, REPRISES_API_MAX fois de suite au plus ; au-delà, le run rend comme avant (état echec).
// Vécu le 03-12, trois fois sur mini-blue en 30 min (L1034, L277 r2, UXW-5h r2) : le travail était là. L'état garde la machine et l'heure de chaque erreur,
// pour qu'un lead voie une machine qui en accumule.
// JavaScript sans dépendance, comme scripts/attente-fin-run.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule) ;
// la consigne de fin, l'heure locale et l'attente lui sont passées par v2/src/run/run.ts.
import { hostname } from 'node:os';

/** Deux reprises de suite au plus, la première après 1 min, la seconde après 5 min (l'erreur elle-même a déjà attendu 13 min chez claude). */
export const REPRISES_API_MAX = 2;
export const ATTENTES_API_MS = [60_000, 5 * 60_000];

/** Les erreurs d'API qui passent : pas de réponse, connexion coupée, délai, erreur serveur (5xx) ou surcharge. Une erreur 4xx (authentification, requête) n'en est pas une. */
const PASSAGERE = /API Error: (?:No response from API|Connection error|Request timed out|(?:500|502|503|504|529)\b|[^\n»]*overloaded)/i;

/** La ligne « API Error: … » d'une erreur passagère trouvée dans `texte` (résultat ou détail de l'échec de la session), null sinon. */
export function erreurApiPassagere(texte) {
  if (!PASSAGERE.test(texte)) return null;
  return /API Error:[^\n»]*/.exec(texte)[0].trim();
}

/** Les reprises faites de suite juste avant la passe `passe` (rang dans `passes`) : chacune notée à la passe qui précède la suivante. */
function reprisesDeSuite(e, passe) {
  const r = e.reprises_api ?? [];
  let n = 0;
  while (n < r.length && r[r.length - 1 - n].passe === passe - 1 - n) n++;
  return n;
}

/** La ligne du journal (et du détail de fin) d'une reprise ; `heure` met l'instant à l'heure locale. */
export const ligneRepriseApi = (r, heure) => `erreur d'API passagère (« ${r.erreur} ») sur ${r.machine} à ${heure(r.quand)} : `
  + `reprise ${r.essai}/${REPRISES_API_MAX} de la session ${r.session} après ${r.attente_s / 60} min (L1050)`;
export const lignesReprisesApi = (e, heure) => (e.reprises_api ?? []).map((r) => ligneRepriseApi(r, heure));

/** La consigne donnée à la session reprise ; `fini` : la consigne du rapport marqué (CONSIGNE_FINI de v2/src/rapport.ts). */
export const consigneRepriseApi = (erreur, fini) =>
  `Ta session s'est arrêtée sur une erreur d'API passagère (« ${erreur} ») : reprends le travail là où tu t'étais arrêté, dans le même dossier, ${fini}.`;

/**
 * Une session qui finit en échec (`r.echec`) : sur une erreur d'API passagère, moins de REPRISES_API_MAX fois de suite, la reprise est notée dans l'état et au
 * journal, le run attend (`o.attendre`, `o.dormir` sans elle, aucune attente quand elle vaut null), puis `relancer` reprend la même session avec la consigne.
 * Sinon l'état passe à echec, le détail cite l'échec (et dit les reprises déjà faites). Rend ce que rend la session : vrai si le travail a fini.
 */
export function echecOuReprise(e, r, o, sauver, relancer) {
  const echec = r.echec ?? '', erreur = erreurApiPassagere(`${r.resultat}\n${echec}`), passe = e.passes?.length ?? 0, faites = reprisesDeSuite(e, passe);
  if (!erreur || !e.session || faites >= REPRISES_API_MAX) {
    e.etat = 'echec';
    e.detail = erreur && faites ? `${echec} — erreur d'API encore là après ${faites} reprises de la même session (L1050)` : echec;
    return false;
  }
  const quand = (o.maintenant ?? (() => new Date()))().toISOString();
  const reprise = { quand, machine: hostname(), erreur, session: e.session, essai: faites + 1, attente_s: ATTENTES_API_MS[faites] / 1000, passe };
  e.reprises_api = [...(e.reprises_api ?? []), reprise];
  sauver(e);
  o.out(ligneRepriseApi(reprise, o.heure));
  if (o.attendre !== null) (o.attendre ?? o.dormir)(ATTENTES_API_MS[faites]);
  return relancer(consigneRepriseApi(erreur, o.fini));
}
