// L1016 (essai) : connaissances par projet. Les sessions de cadence run tournent sans mémoire (autoMemoryEnabled: false, v2/src/socle.ts) ; les pièges
// vécus d'un projet restaient dans la mémoire du lead. Un fichier court par dépôt, `.cadence/connaissances.md`, que la revue de chaque lot enrichit
// d'un piège vécu (agents/code-reviewer.md, skills/lead), est donné au run à la suite de la demande (v2/src/run/run.ts). Borne : 2 000 jetons estimés ;
// au-delà, il n'est pas donné et le run le dit (le lead le raccourcit). Le banc le mesure par un bras `connaissances: true` (v2/src/bench/bras.ts).
// Hors de v2/src : le noyau et la mesure sont à leur budget de lignes (v2/budget.json). Détail : docs/v2/connaissances.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const FICHIER_CONNAISSANCES = join('.cadence', 'connaissances.md');
export const JETONS_MAX_CONNAISSANCES = 2000;
/** Estimation sans tokenizer : 4 caractères par jeton. @param {string} t */
export const jetonsEstimes = (t) => Math.ceil(t.length / 4);

const RIEN = { bloc: '', ligne: '', jetons: 0 };
/** Les connaissances du dépôt `dossier` : absent ou vide, rien ; au-delà de la borne, rien que la ligne qui le dit. @param {string} dossier */
export function connaissancesDuDepot(dossier) {
  let texte;
  try { texte = readFileSync(join(dossier, FICHIER_CONNAISSANCES), 'utf8').trim(); } catch { return RIEN; }
  if (!texte) return RIEN;
  const jetons = jetonsEstimes(texte);
  if (jetons > JETONS_MAX_CONNAISSANCES) {
    const ligne = `connaissances du projet : ${FICHIER_CONNAISSANCES} non donné à la session, ~${jetons} jetons au-delà de la borne de ${JETONS_MAX_CONNAISSANCES}`;
    return { ...RIEN, ligne: `${ligne} : à raccourcir` };
  }
  const entete = `Connaissances du projet (${FICHIER_CONNAISSANCES}, pièges vécus par les lots précédents, tenus par la revue)`;
  return { jetons, ligne: `connaissances du projet : ${FICHIER_CONNAISSANCES} donné à la session (~${jetons} jetons)`,
    bloc: `\n\n${entete} : tiens-en compte ; ne modifie pas ce fichier.\n\n${texte}\n` };
}

/** Au lancement de cadence run : les connaissances du worktree (le commit de départ), la ligne dite au journal, les jetons notés dans l'état ;
 * rend le bloc. @param {{ id: string; worktree: string; connaissances_jetons?: number }} e @param {(l: string) => void} out */
export function connaissancesDuRun(e, out) {
  const c = connaissancesDuDepot(e.worktree);
  if (c.ligne) out(`cadence run ${e.id} : ${c.ligne}`);
  if (c.bloc) e.connaissances_jetons = c.jetons;
  return c.bloc;
}
/** Le bloc d'un bras du banc déclaré `connaissances: true`, lu dans son clone ; vide pour un autre bras. @param {{ connaissances?: boolean }} d @param {string} clone */
export const connaissancesDuBras = (d, clone) => (d.connaissances ? connaissancesDuDepot(clone).bloc : '');
/** La clé `connaissances` d'une entrée de bras.yaml : seul `true` la pose. @param {object} d */
export const defPieges = (d) => (/** @type {{ connaissances?: unknown }} */ (d).connaissances === true ? { connaissances: true } : {});
