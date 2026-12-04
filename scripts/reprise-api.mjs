// L1050 : une erreur d'API passagère (« API Error: No response from API (waited 3m, then 10m on the retry) ») ne rend plus un cadence run en échec du premier
// coup : la même session est reprise (--resume) après une attente, REPRISES_API_MAX fois de suite au plus ; au-delà, le run rend comme avant (état echec) ; L1055 : « No response from API » une fois par run et par machine.
// Vécu le 03-12, trois fois sur mini-blue en 30 min (L1034, L277 r2, UXW-5h r2) : le travail était là. L'état garde la machine et l'heure de chaque erreur,
// pour qu'un lead voie une machine qui en accumule.
// JavaScript sans dépendance, comme scripts/attente-fin-run.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule) ;
// la consigne de fin, l'heure locale et l'attente lui sont passées par v2/src/run/run.ts.
import { hostname } from 'node:os';

/** Deux reprises de suite au plus, la première après 1 min, la seconde après 5 min (l'erreur elle-même a déjà attendu 13 min chez claude). */
export const REPRISES_API_MAX = 2;
export const ATTENTES_API_MS = [60_000, 5 * 60_000];

/** Les erreurs d'API qui passent : pas de réponse, connexion coupée (tout « Connection lost … » : « mid-response », ECONNRESET chez Claude Code 2.1.332, « before a response was produced », L1053), délai, erreur
 * serveur (5xx) ou surcharge. Une erreur 4xx (authentification, requête) n'en est pas une, même si son corps parle de surcharge (revue r2, Codex 3). */
const PASSAGERE = /^(?!(?:API Error: )?4\d\d\b)(?:API Error: )?(?:No response from API|Connection error|Connection lost\b|Request timed out|(?:500|502|503|504|529)\b|[^\n»]*overloaded)/i;
/** Revue r2 (Codex 2) : le statut HTTP du result (`api_error_status`) décide d'abord ; sans lui, le texte. */
export const STATUTS_PASSAGERS = [429, 500, 502, 503, 504, 529];
const LIGNES = /API Error:[^\n»]*|Connection lost[^\n»]*/gi;
/** L1054 : un 4xx explicite (« API Error: 400 … »), où qu'il soit dans le diagnostic, exclut toute reprise : son corps peut citer « Connection lost » après un »
 * (coupé en ligne à part par LIGNES), ce n'est pas pour autant une coupure (revue Codex de L1053). */
const QUATRE_CENTS = /API Error: 4\d\d\b/i;

/**
 * La ligne « API Error: … » d'une erreur passagère, null sinon. `diagnostic` : le détail de l'échec de la session (`echec` de lire, ../v2/src/bench/bras.ts),
 * jamais le texte final du modèle : un rapport qui cite « API Error: 503 » ne déclenche rien (revue r2, Claude 3). `statut` : `api_error_status` du result ;
 * quand il est là, il décide seul (passager ou jamais), la ligne citée est celle du diagnostic qui le porte, sinon « API Error: <statut> ».
 */
export function erreurApiPassagere(diagnostic, statut = null) {
  const lignes = (diagnostic.match(LIGNES) ?? []).map((l) => l.trim());
  if (statut != null) return STATUTS_PASSAGERS.includes(statut) ? lignes.find((l) => l.startsWith(`API Error: ${statut}`)) ?? `API Error: ${statut}` : null;
  if (QUATRE_CENTS.test(diagnostic)) return null;
  return lignes.find((l) => PASSAGERE.test(l)) ?? null;
}

/** L1055 : « No response from API » (claude a déjà attendu 3 min, puis 10 min sur sa propre relance) est repris une fois par run et par machine, comme une coupure ;
 * revenu sur la même machine, ce n'est plus un incident de l'API mais le réseau ou le proxy de la machine (7 coupures le 03-12 sur mini-blue, aucune ailleurs). */
const SANS_REPONSE = /No response from API/i;
/** La reprise déjà faite dans ce run pour « No response from API » sur cette machine, quand `erreur` en est une autre ; null sinon. */
function recidiveSansReponse(e, erreur) {
  if (!SANS_REPONSE.test(erreur)) return null;
  const machine = hostname();
  return (e.reprises_api ?? []).find((r) => r.machine === machine && SANS_REPONSE.test(r.erreur)) ?? null;
}
/** La ligne de fin d'une récidive (journal et détail de l'état echec). */
export const ligneRecidive = (r, heure) => `« No response from API » revenu sur ${r.machine} après la reprise de ${heure(r.quand)} (la session ${r.session} reprise une fois) : `
  + `réseau ou proxy de ${r.machine} à vérifier ; relancer le run sur une autre machine (L1055)`;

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

const rendreEchec = (e, detail) => { e.etat = 'echec'; e.detail = detail; return false; };

/**
 * Une session qui finit en échec (`r.echec`, `r.statut`) : sur une erreur d'API passagère (cherchée dans le détail de l'échec et le statut, revue r2), moins de REPRISES_API_MAX fois de suite, la reprise est notée dans l'état et au
 * journal, le run attend (`o.attendre`, `o.dormir` sans elle, aucune attente quand elle vaut null), puis `relancer` reprend la même session avec la consigne.
 * Sinon l'état passe à echec, le détail cite l'échec (et dit les reprises déjà faites). Rend ce que rend la session : vrai si le travail a fini.
 */
export function echecOuReprise(e, r, o, sauver, relancer) { // L1053 : `r.diagnostic`, l'échec sans le texte du modèle (session arrêtée sans result) ; l'erreur n'est cherchée que là
  const echec = r.echec ?? '', erreur = erreurApiPassagere(r.diagnostic ?? echec, r.statut ?? null), passe = e.passes?.length ?? 0, faites = reprisesDeSuite(e, passe);
  if (!erreur || !e.session) return rendreEchec(e, echec);
  const deja = recidiveSansReponse(e, erreur); // L1055 : « No response from API » repris une fois ; revenu sur la même machine, la fin du run nomme la machine et propose d'en changer
  if (deja) { o.out(ligneRecidive(deja, o.heure)); return rendreEchec(e, `${echec} — ${ligneRecidive(deja, o.heure)}`); }
  if (faites >= REPRISES_API_MAX) return rendreEchec(e, `${echec} — erreur d'API encore là après ${faites} reprises de la même session (L1050)`);
  const quand = (o.maintenant ?? (() => new Date()))().toISOString();
  const reprise = { quand, machine: hostname(), erreur, session: e.session, essai: faites + 1, attente_s: ATTENTES_API_MS[faites] / 1000, passe };
  e.reprises_api = [...(e.reprises_api ?? []), reprise];
  sauver(e);
  o.out(ligneRepriseApi(reprise, o.heure));
  if (o.attendre !== null) (o.attendre ?? o.dormir)(ATTENTES_API_MS[faites]);
  return relancer(consigneRepriseApi(erreur, o.fini));
}
