// L1227 (issue #89) : le coût d'une session claude -p tuée avant son result. Sans result, le flux ne porte pas de total_cost_usd :
// le run notait 0,00 $ pour une session de 4 h. Chaque message de l'assistant porte pourtant son modèle et ses jetons (message.usage) ;
// leur somme, au tarif du modèle, estime ce que la session a coûté. JavaScript sans dépendance, comme scripts/jetons-session.mjs ;
// sa déclaration est cout-session.d.mts.

/**
 * Tarifs publics en $ par million de jetons (relevés le 2026-11-03) : entrée, sortie, lecture du cache. L'écriture du cache est comptée
 * deux fois l'entrée (cache d'une heure de Claude Code, la convention de src/perf/perf-config.ts). Un modèle absent n'est pas compté :
 * il est nommé dans `inconnus`, jamais pris pour un autre.
 */
export const TARIFS = {
  'claude-fable-5-2': [8, 40, 0.2],
  'claude-fable-5-1': [10, 50, 1],
  'claude-fable-5': [10, 50, 1],
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-opus-5': [5, 25, 0.5],
  'claude-opus-4-8': [5, 25, 0.5],
  'claude-opus-4-7': [5, 25, 0.5],
  'claude-opus-4-6': [5, 25, 0.5],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-sonnet-5': [2, 10, 0.2],
  'claude-sonnet-4-6': [3, 15, 0.3],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
  'claude-haiku-4-5': [1, 5, 0.1],
};

/**
 * Le tarif d'un identifiant de modèle : exact, ou suivi d'une date (-20251001) ou de [1m]. Jamais par préfixe : claude-opus-5 n'est pas
 * claude-opus-5-5, ni claude-fable-5 claude-fable-5-2.
 */
export function tarifDe(modele) {
  const nu = String(modele ?? '').replace(/\[1m\]$/i, '').replace(/-\d{8}$/, '');
  return Object.hasOwn(TARIFS, nu) ? TARIFS[nu] : undefined;
}

/** Le dernier usage de chaque message de l'assistant (par id ; sans id, par ligne), ou de ceux venus après le dernier result (`apresResult`). */
function messagesDuFlux(stdout, apresResult) {
  let vus = new Map(), result = false;
  for (const [i, l] of String(stdout ?? '').split('\n').entries()) {
    let ev;
    try { ev = JSON.parse(l); } catch { continue; }
    if (ev?.type === 'result') { result = true; if (apresResult) vus = new Map(); }
    if (ev?.type === 'assistant' && ev.message?.usage) vus.set(ev.message.id ?? `#${i}`, { modele: ev.message.model, u: ev.message.usage });
  }
  return { messages: [...vus.values()], result };
}

/** Le prix d'un usage au tarif [entrée, sortie, lecture du cache] ; l'écriture du cache, deux fois l'entrée. */
const prix = ([entree, sortie, lecture], u) => ((u.input_tokens ?? 0) * entree + (u.cache_creation_input_tokens ?? 0) * entree * 2
  + (u.cache_read_input_tokens ?? 0) * lecture + (u.output_tokens ?? 0) * sortie) / 1e6;

/**
 * Le coût estimé des messages de l'assistant de `stdout` (stream-json), sous-agents compris. Un message est émis une fois par bloc de
 * contenu, avec le même id et des jetons qui grandissent : le dernier compte, une seule fois. `apresResult` : seulement les messages
 * venus après le dernier result (ceux que son total_cost_usd ne compte pas). `usd` : somme des modèles connus ; `inconnus` : les modèles
 * sans tarif, dont les jetons ne sont pas comptés ; `messages` : le nombre de messages lus ; `result` : le flux a un result.
 */
export function coutEstime(stdout, { apresResult = false } = {}) {
  const { messages, result } = messagesDuFlux(stdout, apresResult), inconnus = new Set();
  let usd = 0;
  for (const { modele, u } of messages) {
    const t = tarifDe(modele);
    if (t) usd += prix(t, u);
    else inconnus.add(String(modele ?? '?'));
  }
  return { usd, inconnus: [...inconnus], messages: messages.length, result };
}

/**
 * Le coût d'une session pour v2/src/session/claude.ts (lire) : `fin`, son dernier result. Sans lui (session tuée), l'estimation de tous ses
 * messages ; avec lui, son total_cost_usd plus l'estimation des messages venus après (un tour coupé). `estime` : une part est estimée.
 */
export function coutDeSession(stdout, fin) {
  const c = coutEstime(stdout, { apresResult: !!fin });
  return { cout: (fin?.total_cost_usd ?? 0) + c.usd, ...(c.messages ? { estime: { inconnus: c.inconnus } } : {}) };
}

/** La ligne du journal d'une session arrêtée dont une part du coût est estimée ; null sinon. */
export function ligneCoutEstime(stdout) {
  const fin = coutEstime(stdout).result, c = coutEstime(stdout, { apresResult: fin });
  if (!c.messages) return null;
  const inconnus = c.inconnus.length ? ` ; modèle(s) sans tarif, non compté(s) : ${c.inconnus.join(', ')}` : '';
  return `coût de la session arrêtée${fin ? ' après son dernier result' : ''}, estimé d'après les jetons de ${c.messages} message(s) : ${c.usd.toFixed(2)} $${inconnus}`;
}
