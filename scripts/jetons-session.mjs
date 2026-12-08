// L820 : les jetons d'une session de cadence run (v2/src/session/claude.ts, `lire`), gardés dans chaque passe de son état (`passes[].jetons`) pour que
// `cadence perf` (src/perf/perf-runs.ts) remplisse « tokens par lot » et « part des tokens de revue » d'un lot fait par run.
// JavaScript sans dépendance, comme scripts/plafond-escalade.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { contexteDeSession } from './contexte-session.mjs'; // L938 : le contexte de chaque appel et ce qui l'a fait grossir

/** Un agent de revue : cadence:code-reviewer, ux-reviewer, qa-reviewer, un relecteur… */
const AGENT_DE_REVUE = /review|revue|relect/i;
const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Les quatre compteurs du `modelUsage` d'un result (cumulés depuis le début de l'appel), sommés sur les modèles, agents compris. */
export function jetonsDuResult(modelUsage) {
  const u = Object.values(modelUsage ?? {});
  const somme = (k) => u.reduce((s, m) => s + n(m?.[k]), 0);
  return { entree: somme('inputTokens'), ecriture_cache: somme('cacheCreationInputTokens'), lecture_cache: somme('cacheReadInputTokens'), sortie: somme('outputTokens') };
}

const evenement = (l) => {
  try { return JSON.parse(l); } catch { return null; }
};
const blocs = (e) => (Array.isArray(e.message?.content) ? e.message.content : []);
/** L'appel d'un agent de revue (outil Task ou Agent dont le `subagent_type` parle de revue). */
const agentDeRevue = (b) => (b.name === 'Task' || b.name === 'Agent') && typeof b.input?.subagent_type === 'string' && AGENT_DE_REVUE.test(b.input.subagent_type);
/** Le compte d'un message : entrée + écriture du cache + sortie, sans la lecture du cache (le `counted` des anciens journaux de vague). */
const compte = (u) => n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.output_tokens);

/** Note les appels d'outil de `e` qui ouvrent une revue : ceux d'un agent de revue, et tout appel fait dans une revue (un agent lancé par le relecteur). */
function noterAppels(e, dansRevue, revue) {
  for (const b of blocs(e)) if (b?.type === 'tool_use' && typeof b.id === 'string' && (dansRevue || agentDeRevue(b))) revue.add(b.id);
}

/**
 * Les jetons comptés des agents de revue d'un flux stream-json : chaque message d'assistant dont le `parent_tool_use_id` est l'appel d'un agent de
 * revue (ou d'un outil appelé par lui), une fois par id de message (un message arrive en un événement par bloc, même `usage` : le dernier vaut).
 */
export function jetonsDeRevue(stdout) {
  const revue = new Set(), vus = new Map();
  for (const e of stdout.split('\n').map(evenement)) {
    if (e?.type !== 'assistant' || !e.message) continue;
    const dansRevue = typeof e.parent_tool_use_id === 'string' && revue.has(e.parent_tool_use_id);
    noterAppels(e, dansRevue, revue);
    if (dansRevue && e.message.usage) vus.set(e.message.id ?? `#${vus.size}`, compte(e.message.usage));
  }
  return [...vus.values()].reduce((s, x) => s + x, 0);
}

/**
 * Les jetons d'une session qui a rendu son result : les quatre compteurs et `revue`, la part de ses agents de revue ; undefined quand le result n'a pas
 * de `modelUsage` (sortie json d'une version ancienne) : des jetons inconnus ne sont jamais 0. L938 : `contexte`, le contexte de ses appels
 * (scripts/contexte-session.mjs), absent quand le flux ne chiffre aucun appel.
 */
export function jetonsDeSession(modelUsage, stdout) {
  if (!modelUsage || typeof modelUsage !== 'object') return undefined;
  const contexte = contexteDeSession(stdout);
  return { ...jetonsDuResult(modelUsage), revue: jetonsDeRevue(stdout), ...(contexte ? { contexte } : {}) };
}

/** Note dans la passe d'un run l'id exact du modèle de sa session (issue #61) et ses jetons (L820) ; rien de ce que la sortie ne dit pas. */
export function noterPasse(passe, id, jetons) {
  if (id) passe.id_modele = id;
  if (jetons) passe.jetons = jetons;
}
