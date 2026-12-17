// L1126 : les étapes d'un run de cadence run, notées dans son état au moment où il y entre (session, porte, revue, intégration, fin).
// La salle des machines (cadence salle, src/salle/) les lit : un appareil change de balise quand une étape est notée ici, jamais entre deux.
// JavaScript sans dépendance, comme scripts/maquette-du-run.mjs : v2/src/run/run.ts l'importe hors de son rootDir.

/** Note l'entrée dans l'étape `nom` (une étape déjà en cours n'est pas notée deux fois) ; rend l'état, que l'appelant sauve. */
export function noterEtape(e, nom, maintenant = new Date()) {
  if (e.etapes?.at(-1)?.nom !== nom) e.etapes = [...(e.etapes ?? []), { nom, depuis: maintenant.toISOString() }];
  return e;
}

/**
 * L1214 : le délai de chaque commande de la porte (`delai` ms, celui que la ligne « porte du run » imprime, allongé selon les workers, L812), noté sur
 * l'entrée « porte » en cours : la salle le lit pour ne pas dire bloqué un run vivant dont les tests tournent. Hors de la porte, rien n'est noté
 * (une porte d'avant garde le sien) ; rend l'état, que l'appelant sauve.
 */
export function noterDelaiCommandes(e, delai) {
  const x = e.etapes?.at(-1);
  if (x?.nom === 'porte') x.delai_ms = delai;
  return e;
}

/** Les sujets des sessions de cadence run qui changent d'étape, définis ici seulement : v2/src/run/run.ts les importe (revue L1126 7b0f5b83). */
export const SUJET_CONFLIT = 'résolution du conflit au rebase', SUJET_REVUE = 'revue de la boucle', SUJET_QA = 'QA après livraison';
const ETAPE_DU_SUJET = { [SUJET_REVUE]: 'revue', [SUJET_QA]: 'qa' };
/**
 * L'étape d'une session selon son sujet : une passe de revue de la boucle (run.loop) est la revue, la QA après livraison est la QA. La résolution
 * d'un conflit au rebase reste dans l'étape où se trouve le run (la dernière que `e` a notée, hors fin) : au rebase de
 * l'intégration, il reste à l'intégration au lieu de revenir à « Session » (revue L1126). Toute autre session est la session.
 */
export function etapeDeSujet(sujet, e) {
  if (sujet === SUJET_CONFLIT) return (e?.etapes ?? []).filter((x) => x.nom !== 'fin').at(-1)?.nom ?? 'session';
  return (sujet && ETAPE_DU_SUJET[sujet]) || 'session';
}
