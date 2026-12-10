// L1126 : les étapes d'un run de cadence run, notées dans son état au moment où il y entre (session, porte, revue, intégration, fin).
// La salle des machines (cadence salle, src/salle/) les lit : un appareil change de balise quand une étape est notée ici, jamais entre deux.
// JavaScript sans dépendance, comme scripts/maquette-du-run.mjs : v2/src/run/run.ts l'importe hors de son rootDir.

/** Note l'entrée dans l'étape `nom` (une étape déjà en cours n'est pas notée deux fois) ; rend l'état, que l'appelant sauve. */
export function noterEtape(e, nom, maintenant = new Date()) {
  if (e.etapes?.at(-1)?.nom !== nom) e.etapes = [...(e.etapes ?? []), { nom, depuis: maintenant.toISOString() }];
  return e;
}

const ETAPE_DU_SUJET = { 'revue de la boucle': 'revue', 'QA après livraison': 'qa' };
/** L'étape d'une session selon son sujet : une passe de revue de la boucle (run.loop) est la revue, la QA après livraison est la QA. */
export const etapeDeSujet = (sujet) => (sujet && ETAPE_DU_SUJET[sujet]) || 'session';
