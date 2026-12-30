// L1137 (compte pro, 10-12) : un run rendu disait à --liste « rapport sans marqueur : à vérifier dans le journal », et il fallait lire le journal pour
// savoir pourquoi il s'était arrêté. L'état garde donc `cause` : une ligne, pourquoi le run s'est arrêté, tirée de son état et de son détail par la seule
// fonction `causeDuRun`, posée à CHAQUE écriture de l'état (`poserCause`, appelée par sauver de v2/src/run/run.ts et par l'écriture de
// scripts/reponse-fond.mjs) : un run repris (en-cours) la perd à la même écriture, une cause d'un arrêt d'avant ne survit jamais à sa reprise.
// --liste la recalcule de l'état relu (même fonction) : elle ne peut pas dire autre chose que l'état qu'elle affiche, même lue d'un état écrit avant L1137.
// JavaScript, comme scripts/sans-integration-run.mjs : le budget de lignes de v2/src (R29).

import { renameSync, writeFileSync } from 'node:fs';
import { lignesListePerime } from './environnement-run.mjs';
import { ligneHorloge } from './horloge-machine.mjs';
import { stripAnsi } from './rouges-porte.mjs';

/** Longueur d'une cause ; au-delà, coupée et marquée « … » (le détail de l'état et le journal gardent le reste). */
export const CAUSE_MAX = 200;
/** États où le run ne s'est pas arrêté (il travaille, ou son processus est mort sans écrire : le journal le dit, causeListe de v2/src/trace.ts). */
const EN_MARCHE = ['en-cours', 'interrompu'];
/** États dont --liste dit déjà la raison ailleurs : intégré (la ligne), fini sans intégration (branche à revoir), quota (limite et reprise). */
const DITS_AILLEURS = ['integre', 'fini-sans-integration', 'quota'];

const uneLigne = (s) => s.replace(/\s+/g, ' ').trim();
const lignes = (t) => String(t ?? '').split('\n').map(uneLigne).filter(Boolean);
const couper = (s, max = CAUSE_MAX) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

// Revue du 16-12 : la cause prenait la DERNIÈRE ligne du détail, or cadence écrit ses propres lignes autour de la sortie de la commande : le plafond
// mémoire en 2e ligne, suivi de la fin de la sortie (un test vert était donné pour cause), la consigne de régénération ou la raison du rejeu en dernière.
// Ces lignes sont reconnues à la place où cadence les écrit (jamais au milieu de la sortie, qu'une suite peut imprimer à l'identique).
/** 2e ligne d'une commande tuée au plafond mémoire (lignePlafondAtteint de scripts/plafond-memoire.mjs, écrite par jouerCommande de v2/src/run/rejeu.ts). */
const PLAFOND = /^plafond mémoire atteint \(run\.memoryMax = /;
/** Dernière ligne d'une commande tuée par un signal au rejeu aussi (ligneSignal de rejeu.ts) : ce qui lui est arrivé, sans le conseil ; null sinon. */
function signal(l) {
  const debut = ' » tuée par un signal (', fin = ') au rejeu aussi', i = l.indexOf(debut), j = l.indexOf(`${fin} — `);
  return l.startsWith('porte du run : « ') && i > 0 && j > i ? l.slice(i + 3, j + fin.length) : null;
}
/** Dernière ligne ajoutée par le rejeu seul des rouges (rejeuSeul de rejeu.ts) : ce que le rejeu a fait, pas l'échec. */
const REJEU = /^(rejeu seul des rouges \(L842[,)]|rouges non rejoués seuls \(L842\) : )/;
/** Dernière ligne d'une régénération rouge (regenerer de v2/src/run/regenerer.ts) : la consigne destinée à la session. */
const CONSIGNE = /^\((régénération jouée par cadence run avant la porte, run\.regenerate|commite ou retire ton travail sur ces fichiers ; régénération jouée par cadence run|le commit des fichiers générés est refusé, )/;
/** Le bilan d'un lanceur de tests (vitest, jest, node --test, pytest, dotnet test) : vitest écrit encore « Start at » et « Duration » après le sien. */
const pytest = (l) => l.startsWith('=') && l.endsWith('=') && /\b\d+ (failed|errors?)\b/.test(l) && / in [\d.]+s\b/.test(l);
const BILANS = [(l) => /^Tests:?\s+\d+ failed\b/.test(l), (l) => /^Test Files\s+\d+ failed\b/.test(l), (l) => /^# fail [1-9]\d*$/.test(l), pytest, (l) => /^(Failed|Échec)\s?!\s+-\s/.test(l)];

/** L'échec dans la sortie `l` d'une commande (lignes de cadence retirées) : le dernier bilan d'un lanceur, sinon sa dernière ligne. */
function echec(l) {
  for (const b of BILANS) { const x = l.findLast(b); if (x) return x; }
  return l.at(-1);
}

/** L1127 : la sortie sans la ligne de l'horloge, la dernière que la porte écrit (après celle du rejeu), et ce que la cause ajoute après l'échec : un saut
 * est vu à côté de tout rouge, une erreur de compilation comprise ; il est un indice, jamais la cause. */
function sansHorloge(corps) {
  const horloge = ligneHorloge(corps.at(-1) ?? '');
  return { corps: horloge ? corps.slice(0, -1) : corps, indice: horloge === 'instable' ? ' (vu aussi : horloge de la machine instable)' : '' };
}

/** La sortie rouge de la porte du run en une ligne, pour le journal (« porte rouge (…) corrigée par la session », run.ts) : sa commande et sa dernière
 * ligne ; celle de l'horloge est écartée (revue L1127 : elle cachait la dernière ligne de la commande). */
export const enBref = (sortie) => {
  const l = sansHorloge(sortie.split('\n').map((x) => x.trim()).filter(Boolean)).corps;
  return l.length > 1 ? `${l[0]} … ${l.at(-1)}` : l[0] ?? '';
};

/** La porte rouge : la commande rouge (« $ <commande> », première ligne de la sortie, rejeu.ts) et son échec — la ligne du plafond mémoire ou du signal
 * quand cadence l'a écrite, sinon le bilan du lanceur ou la dernière ligne de la sortie, la consigne de régénération et la ligne du rejeu écartées.
 * Une régénération rouge est dite telle : la même commande rouge à la porte ne donne pas la même cause. Sans « $ » (un refus écrit par cadence : verrou
 * du lot refusé par npm ci, cadence.yaml refusé), la première ligne dit le refus, les suivantes le geste attendu de la session. */
function porteRouge(detail) {
  const l = lignes(stripAnsi(String(detail ?? '')));
  if (!l[0]?.startsWith('$ ')) return l.length ? `porte rouge : ${l[0].replace(/^porte du run : /, '').replace(/ :$/, '')}` : 'porte rouge (sortie vide)';
  const cmd = l[0].slice(2);
  const { corps: sortie, indice } = sansHorloge(l.slice(1));
  let corps = sortie, quoi = 'porte rouge', fin;
  if (PLAFOND.test(corps[0] ?? '')) fin = corps[0].split(' — ')[0];
  else if (signal(corps.at(-1) ?? '')) fin = signal(corps.at(-1));
  else {
    if (CONSIGNE.test(corps.at(-1) ?? '')) { quoi = 'porte rouge (régénération)'; corps = corps.slice(0, -1); } else if (REJEU.test(corps.at(-1) ?? '')) corps = corps.slice(0, -1);
    fin = echec(corps);
  }
  return couper(`${quoi} sur « ${cmd} »${fin ? ` : ${fin}` : ''}`, CAUSE_MAX - indice.length) + indice; // l'indice survit à la coupe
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
 * en-cours d'un processus mort lu interrompu) ; la cause est recalculée de l'état relu, jamais lue d'un champ qui aurait pu vieillir. Revue du 16-12 :
 * un environnement périmé dont --liste écrit les problèmes sous la ligne (lignesListePerime) ne les répète pas dans la note, qui en dit le nombre. */
export function noteCause(e, vu) {
  if (EN_MARCHE.includes(vu) || DITS_AILLEURS.includes(vu)) return '';
  const n = vu === 'environnement-perime' ? lignesListePerime({ ...e, etat: vu }).length / 2 : 0;
  if (n) return `cause : environnement périmé (${n} problème${n > 1 ? 's' : ''}, ci-dessous)`;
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
