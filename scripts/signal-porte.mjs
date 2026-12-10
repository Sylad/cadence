// L932 : une commande de porte (ou un outil d'analyse) tuée par un signal — V8 « Trace/breakpoint trap » (133), une erreur de segmentation (139) —
// n'a rien dit du code : elle est rejouée UNE fois avant de compter rouge, et une mort par signal qui se reproduit n'ouvre jamais de passe de correction.
// Vécu 26-11 (L879, tsc + qualite en signal 5, 12 verts sur 13 rejoués) et 27-11 (codex L110, ESLint planté une fois, 15 passes saines ensuite, puis
// une correction qui a changé la commande eslint de cadence.yaml). JavaScript sans dépendance : scripts/analyse.mjs et v2/src/run/rejeu.ts l'importent.
import { constants } from 'node:os';

/** Ce que la sortie d'une commande dit quand elle a déjà rejoué elle-même un outil tué par un signal (scripts/analyse.mjs) : la porte ne la rejoue pas encore. */
export const DEJA_REJOUE = 'rejoué une fois après un signal (L932)';

/**
 * Le code « 128 + n » d'un processus tué par le signal n, ou null : sorti par lui-même, ou au délai (`spawnSync` tue au délai par SIGTERM : un délai
 * dépassé n'est pas un plantage). `r` : le résultat de `spawnSync` (status, signal, error). Un shell (`bash -c`) rend 128 + n quand l'outil qu'il lance
 * meurt d'un signal ; seuls 129 à 192 (signaux 1 à 64) sont lus ainsi : 128 et 255 sont des sorties ordinaires.
 */
export function codeDeSignal(r) {
  if (r.error?.code === 'ETIMEDOUT') return null;
  if (r.status === null || r.status === undefined) return r.signal ? 128 + (constants.signals[r.signal] ?? 0) : null;
  return r.status > 128 && r.status <= 192 ? r.status : null;
}

/** Le nom du signal d'un code 128 + n (« SIGTRAP » pour 133), ou « signal n » quand le système ne le nomme pas. */
export function nomDuSignal(code) {
  const n = code - 128;
  return Object.entries(constants.signals).find(([, v]) => v === n)?.[0] ?? `signal ${n}`;
}

/** « code 133, SIGTRAP » */
export const signalDit = (code) => `code ${code}, ${nomDuSignal(code)}`;

/**
 * Joue `jouer()` ; tuée par un signal (`code(x)` non nul) et sans `deja(x)`, la passe est dite par `dire(code)` et rejouée UNE fois.
 * `x` : la dernière passe ; `signal` : son code quand elle a été tuée aussi (ou la première, déjà rejouée selon `deja`), null sinon.
 */
export function rejouerSurSignal(jouer, { code, dire, deja = () => false }) {
  const premiere = jouer(), tue = code(premiere);
  if (tue === null || deja(premiere)) return { x: premiere, signal: tue };
  dire(tue);
  const x = jouer();
  return { x, signal: code(x) };
}

/**
 * Un outil d'analyse (scripts/analyse.mjs) joué par `jouer()` (un résultat de spawnSync) : tué par un signal, rejoué une fois, dit par `dire` ;
 * tué encore, lève une erreur qui porte le code du signal (`signal`), rendu par `refusDErreur` comme code de sortie de l'analyse.
 */
export function rejouerOutil(jouer, outil, dire = () => {}) {
  const { x, signal } = rejouerSurSignal(jouer, { code: codeDeSignal, dire: (c) => dire(`analyse : ${outil.name} tué par un signal (${signalDit(c)}) : ${DEJA_REJOUE}`) });
  if (signal === null) return x;
  const raison = `tué par un signal deux fois de suite (${signalDit(signal)}) — un plantage de l'outil, pas une violation du code`;
  throw Object.assign(new Error(`${outil.name} : « ${outil.command} » ${raison} : ${`${x.stderr ?? ''}`.trim().slice(-300) || '(stderr vide)'}`), { signal });
}

const DEJA_LU = new RegExp(`^analyse : (.+) tué par un signal \\(code (\\d+), [^)]*\\) : ${DEJA_REJOUE.replace(/[()]/g, '\\$&')}$`, 'gm');
/** L1026 : les outils qu'une sortie d'analyse dit avoir rejoués elle-même après un signal (rejouerOutil), `{ outil, code }` chacun. */
export const outilsRejoues = (texte) => [...texte.matchAll(DEJA_LU)].map((m) => ({ outil: m[1], code: Number(m[2]) }));

/**
 * L1026 : la ligne d'un plantage rejoué (une commande de porte, ou un outil de son analyse), gardée dans l'état du run et reprise au détail de fin :
 * un rejeu vert ne jette pas le plantage (L851 avait retiré pour cela son rejeu de scripts/qualite.mjs, 299fea53, qui ne le disait que sur stderr).
 */
export function ligneSignalRejoue({ commande, code, outil }) {
  const qui = outil ? `« ${commande} », l'outil ${outil} tué` : `« ${commande} » tuée`, e = outil ? '' : 'e';
  return `plantage rejoué : ${qui} par un signal (${signalDit(code)}), rejoué${e} une fois sans passe de correction (L932) — un plantage de l'outil, `
    + 'à réparer s\'il revient d\'un run à l\'autre (L1026)';
}

/** Le refus d'un outil qui a levé : code 2 (rapport absent ou illisible), ou le code du signal qui l'a tué deux fois (L932). */
export const refusDErreur = (e) => ({ code: e.signal ?? 2, texte: e.message });
