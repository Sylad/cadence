// L1137 (compte pro, 10-12) : un run rendu disait à --liste « rapport sans marqueur : à vérifier dans le journal », et il fallait lire le journal pour
// savoir pourquoi il s'était arrêté. L'état garde donc `cause` : une ligne, pourquoi le run s'est arrêté, tirée de son état et de son détail par la seule
// fonction `causeDuRun`, posée à CHAQUE écriture de l'état (`poserCause`, appelée par sauver de v2/src/run/run.ts et par l'écriture de
// scripts/reponse-fond.mjs) : un run repris (en-cours) la perd à la même écriture, une cause d'un arrêt d'avant ne survit jamais à sa reprise.
// --liste la recalcule de l'état relu (même fonction) : elle ne peut pas dire autre chose que l'état qu'elle affiche, même lue d'un état écrit avant L1137.
// JavaScript, comme scripts/sans-integration-run.mjs : le budget de lignes de v2/src (R29).

import { renameSync, writeFileSync } from 'node:fs';

/** Longueur d'une cause ; au-delà, coupée et marquée « … » (le détail de l'état et le journal gardent le reste). */
export const CAUSE_MAX = 200;
/** États où le run ne s'est pas arrêté (il travaille, ou son processus est mort sans écrire : le journal le dit, causeListe de v2/src/trace.ts). */
const EN_MARCHE = ['en-cours', 'interrompu'];
/** États dont --liste dit déjà la raison ailleurs : intégré (la ligne), fini sans intégration (branche à revoir), quota (limite et reprise). */
const DITS_AILLEURS = ['integre', 'fini-sans-integration', 'quota'];

const uneLigne = (s) => s.replace(/\s+/g, ' ').trim();
const lignes = (t) => String(t ?? '').split('\n').map(uneLigne).filter(Boolean);
const couper = (s) => (s.length > CAUSE_MAX ? `${s.slice(0, CAUSE_MAX - 1).trimEnd()}…` : s);

/** La porte rouge : la commande rouge (« $ <commande> », première ligne de la sortie, rejeu.ts) et la dernière ligne de sa sortie (le bilan du lanceur,
 * la ligne du signal ou du plafond mémoire). Deux rouges d'une même commande se distinguent par leur bilan ; la sortie seule, sans « $ », par sa fin. */
function porteRouge(detail) {
  const l = lignes(detail), cmd = l[0]?.startsWith('$ ') ? l[0].slice(2) : undefined, fin = cmd ? l.slice(1).at(-1) : l.at(-1);
  if (cmd) return `porte rouge sur « ${cmd} »${fin ? ` : ${fin}` : ''}`;
  return fin ? `porte rouge : ${fin}` : 'porte rouge (sortie vide)';
}

/** Une ligne : pourquoi le run `e` s'est arrêté ; undefined tant qu'il travaille (en-cours) ou que son processus est mort sans le dire (interrompu). */
export function causeDuRun(e) {
  if (EN_MARCHE.includes(e.etat)) return undefined;
  const premiere = lignes(e.detail)[0];
  let c;
  if (e.etat === 'porte-rouge') c = porteRouge(e.detail);
  // attente : la première ligne de la question, ou l'arrêt « maquette non soumise (L875) » (lot-visible.ts) ; aucun préfixe qui dirait laquelle des
  // deux : une question peut commencer par n'importe quoi, et l'état « attente » dit déjà que le lead a la main.
  else if (e.etat === 'environnement-perime' && e.perime?.length) c = `environnement périmé : ${e.perime.map((x) => uneLigne(x.probleme)).join(' ; ')}`;
  else if (e.etat === 'integre') c = `intégré${e.integre ? ` (${e.cible} = ${e.integre})` : ''}`;
  else c = premiere ?? `${e.etat} (détail vide)`;
  return couper(c);
}

/** Pose `cause` sur l'état avant son écriture, ou la retire (run qui travaille) ; rend l'état. */
export function poserCause(e) {
  const c = causeDuRun(e);
  if (c) e.cause = c; else delete e.cause;
  return e;
}

/** La note de --liste : « cause : … » d'un run arrêté, '' quand la raison est déjà dite ailleurs ou qu'il n'est pas arrêté. `vu` : l'état vu (etatVu,
 * en-cours d'un processus mort lu interrompu) ; la cause est recalculée de l'état relu, jamais lue d'un champ qui aurait pu vieillir. */
export function noteCause(e, vu) {
  if (EN_MARCHE.includes(vu) || DITS_AILLEURS.includes(vu)) return '';
  const c = causeDuRun({ ...e, etat: vu });
  return c ? `cause : ${c}` : '';
}

/** Les notes d'arrêt de --liste : la cause, puis l'origine du rapport (`origine`, origineRapport de v2/src/rapport.ts) ; un rapport sans marqueur ne
 * dit plus « à vérifier dans le journal » quand la cause dit déjà pourquoi le run s'est arrêté. */
export function notesArret(e, vu, origine) {
  const cause = noteCause(e, vu);
  return [cause, e.rapport_tour && !(cause && e.rapport_sans_marqueur) ? origine(e) : ''];
}

/** Écriture atomique d'un état (temporaire `<fichier>.<pid>.tmp` puis rename), sa cause posée : sauver de v2/src/run/run.ts et scripts/reponse-fond.mjs. */
export function ecrireEtat(e, fichier = e.fichier) {
  poserCause(e);
  const t = `${fichier}.${process.pid}.tmp`;
  writeFileSync(t, JSON.stringify(e, null, 1)); renameSync(t, fichier);
  return e;
}
