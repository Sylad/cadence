// L1304 (#106) : le temps de compactage d'un run de cadence run. Vécu le 29-12 : un run de 246 min dont 54 min (22 %) en 22 compactages, et
// `cadence inspect` disait 0 min perdue. Claude Code écrit chaque compactage dans la transcription de la session (ligne `system` / `compact_boundary`,
// durée `compactMetadata.durationMs`) : à la fin du run, cadence run les compte dans l'état (`compactages`), lu par `cadence inspect` et `cadence perf`.
// Au-delà de `run.compactLossPercent` de cadence.yaml (10 % de la durée du run par défaut, `false` : jamais), ces minutes sont du temps perdu.
// Fil principal seul, comme la mesure du contexte (L938) : un sous-agent compacte le sien, souvent pendant que le fil avance.
// JavaScript hors de v2/src, comme scripts/plafond-escalade.mjs : le budget de lignes de v2/src (R29) garde la colle seule.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { lireSeuilCompactage, SEUIL_COMPACTAGE_DEFAUT } from './regeneration.mjs';
import { transcriptDeSession } from './reponse-revue.mjs';

/** `run.compactLossPercent` du cadence.yaml de `dossier` : un pourcentage, ou null (`false` : jamais du temps perdu) ; une forme mal formée lève. */
export function seuilDuDepot(dossier) {
  const f = join(dossier, 'cadence.yaml');
  return lireSeuilCompactage(existsSync(f) ? parse(readFileSync(f, 'utf8'))?.run : undefined, 'cadence.yaml');
}

/** Les compactages d'une transcription, par `uuid` : leur durée en ms, null quand la ligne ne la dit pas. Une ligne illisible (coupée) est sautée. */
export function compactagesDeTranscript(texte) {
  const vus = new Map();
  for (const [i, ligne] of texte.split('\n').entries()) {
    if (!ligne.includes('compact_boundary')) continue; // évite d'analyser des Mo de lignes ; le vrai tri se fait sur les champs
    let l;
    try { l = JSON.parse(ligne); } catch { continue; }
    if (l?.type !== 'system' || l.subtype !== 'compact_boundary' || l.isSidechain === true) continue;
    const ms = l.compactMetadata?.durationMs;
    vus.set(l.uuid ?? `ligne ${i}`, typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : null);
  }
  return vus;
}

/**
 * La mesure d'un run sur toutes ses sessions (`cout_sessions`, et la courante), ou null quand aucune transcription n'est lisible (non mesuré, jamais 0).
 * `env` : celui des sessions (CLAUDE_CONFIG_DIR, HOME).
 */
export function mesurerCompactages(e, env, maintenant = Date.now()) {
  const vus = new Map(), sessions = [...new Set([...Object.keys(e.cout_sessions ?? {}), e.session])].filter(Boolean);
  let illisibles = 0;
  for (const session of sessions) {
    try {
      const f = transcriptDeSession({ worktree: e.worktree, session }, env);
      for (const [uuid, ms] of compactagesDeTranscript(readFileSync(f, 'utf8'))) vus.set(uuid, ms);
    } catch { illisibles++; } // pas de transcription, ou illisible : dite dans la mesure
  }
  if (sessions.length === illisibles) return null;
  let seuil = SEUIL_COMPACTAGE_DEFAUT;
  try { seuil = seuilDuDepot(e.repo); } catch { /* refusée au lancement ; changée depuis : la fin du run n'échoue pas pour elle */ }
  const durees = [...vus.values()];
  return {
    nombre: durees.length, ms: durees.reduce((n, x) => n + (x ?? 0), 0), sans_duree: durees.filter((x) => x === null).length,
    sessions_illisibles: illisibles, duree_s: Math.max(0, Math.round((maintenant - Date.parse(e.debut)) / 1000)), seuil_pct: seuil,
  };
}

/** Note la mesure dans l'état, ou retire celle d'un tour d'avant quand elle n'est plus possible (périmée, elle se lirait comme celle du run). */
export function noterCompactages(e, env, maintenant) {
  const m = mesurerCompactages(e, env, maintenant);
  if (m) e.compactages = m; else delete e.compactages;
  return e;
}

const dixieme = (n) => Math.round(n * 10) / 10;
/**
 * La part de la durée du run en compactage, en % au dixième, sur les durées connues ; null sans durée de run ou sans aucune durée connue. Arrondie ici et
 * comparée telle quelle au seuil : 10,04 % se dirait « 10 % du run, au-delà du seuil de 10 % ».
 */
export const partCompactage = (c) => (c.duree_s > 0 && c.nombre > c.sans_duree ? dixieme(c.ms / 10 / c.duree_s) : null);
/** Vrai quand les minutes de compactage passent le seuil du run : elles sont alors du temps perdu. */
export const compactagePerdu = (c) => c != null && c.seuil_pct != null && (partCompactage(c) ?? 0) > c.seuil_pct;

/** « 22 fois, 54 min (22 % du run) » ; `part` null : non dite ; une durée absente de la transcription est dite inconnue, jamais 0. */
export function direMesure({ nombre, minutes, part, sans_duree, sessions_illisibles }) {
  const connus = nombre - sans_duree;
  let dit = `${nombre} fois`;
  if (nombre && !connus) dit += ', durée inconnue';
  if (connus) dit += `, ${dixieme(minutes)} min${part === null ? '' : ` (${part} % du run)`}`;
  if (connus && sans_duree) dit += ` et ${sans_duree} de durée inconnue`;
  return sessions_illisibles ? `${dit} ; ${sessions_illisibles} session(s) sans transcription lisible, non comptée(s)` : dit;
}
/** Vrai quand un run a sa ligne : il a compacté, ou une de ses sessions n'a pas pu être lue (son 0 n'est alors pas sûr). */
export const aDireCompactages = (c) => c.nombre > 0 || c.sessions_illisibles > 0;
export const direCompactages = (c) => direMesure({ ...c, minutes: c.ms / 60_000, part: partCompactage(c) });
/** La fin de la ligne de fin de cadence run : vide sous le seuil. */
export const suffixeCompactage = (c) => (compactagePerdu(c) ? ` · compactage : ${direCompactages(c)}` : '');
