// L1227 (issue #89) : le coût d'une session claude -p tuée avant son result. Sans result, le flux ne porte pas de total_cost_usd :
// le run notait 0,00 $ pour une session de 4 h. Chaque message de l'assistant porte pourtant son modèle et ses jetons (message.usage) ;
// leur somme, au tarif du modèle, estime ce que la session a coûté. JavaScript sans dépendance, comme scripts/jetons-session.mjs ;
// sa déclaration est cout-session.d.mts.

/**
 * Tarifs publics en $ par million de jetons (relevés le 2026-11-03) : entrée, sortie, lecture du cache. L'écriture du cache est comptée
 * deux fois l'entrée pour le cache d'une heure de Claude Code, 1,25 fois pour celui de cinq minutes (`usage.cache_creation`, la convention de
 * src/perf/perf-config.ts ; revue L1234) ; sans ce détail, deux fois. Un modèle absent n'est pas compté : il est nommé dans `inconnus`,
 * jamais pris pour un autre.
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

/** Les jetons écrits au cache, à 1,25 × l'entrée (cinq minutes) et à 2 × (une heure, ou sans détail : le cache de Claude Code). */
function ecritures(u) {
  const n = (x) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0), d = u.cache_creation ?? {};
  const cinq = n(d.ephemeral_5m_input_tokens), heure = n(d.ephemeral_1h_input_tokens);
  return { cinq, heure: heure + Math.max(0, n(u.cache_creation_input_tokens) - cinq - heure) };
}

/** Le prix d'un usage au tarif [entrée, sortie, lecture du cache] ; l'écriture du cache, 1,25 ou 2 fois l'entrée (ecritures). */
const prix = ([entree, sortie, lecture], u) => {
  const w = ecritures(u);
  return ((u.input_tokens ?? 0) * entree + (w.cinq * 1.25 + w.heure * 2) * entree
    + (u.cache_read_input_tokens ?? 0) * lecture + (u.output_tokens ?? 0) * sortie) / 1e6;
};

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

/** Les jetons d'un usage (celui d'un result, ou d'un modèle de modelUsage) : entrée, sortie, lecture et écriture du cache. */
const jetons = (u) => ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'inputTokens', 'outputTokens',
  'cacheReadInputTokens', 'cacheCreationInputTokens'].reduce((n, k) => n + (typeof u?.[k] === 'number' && u[k] > 0 ? u[k] : 0), 0);

/**
 * 2e revue de L1234 : ce que les result de la passe disent d'elle, sans passer par l'estimation des messages (dont les jetons de sortie, lus en
 * cours de message, sont incomplets). `usage` d'un result ne compte que son tour ; `modelUsage` et `total_cost_usd` sont cumulés sur la session.
 * `confirme` : le prix des usages de tous les result de la passe, quand les messages du flux n'ont qu'un modèle et qu'il a un tarif (l'usage d'un result
 * ne dit pas le modèle), null sinon. `suite` : les jetons cumulés du dernier result dépassent ceux de la passe, donc le compteur de la session
 * n'est pas reparti de zéro ; faux quand rien ne le prouve (égaux, ou une des deux mesures absente).
 */
function resultsDeLaPasse(stdout, modeles) {
  const usages = [];
  let dernier = null, complet = true;
  for (const l of String(stdout ?? '').split('\n')) {
    let ev;
    try { ev = JSON.parse(l); } catch { continue; }
    if (ev?.type !== 'result') continue;
    dernier = ev;
    if (ev.usage && typeof ev.usage === 'object') usages.push(ev.usage); else complet = false;
  }
  const tarif = modeles.length === 1 ? tarifDe(modeles[0]) : undefined, mesure = complet && usages.length > 0;
  const cumul = Object.values(dernier?.modelUsage ?? {}).reduce((n, u) => n + jetons(u), 0), propre = usages.reduce((n, u) => n + jetons(u), 0);
  return { confirme: mesure && tarif ? usages.reduce((n, u) => n + prix(tarif, u), 0) : null, suite: mesure && cumul > propre };
}

/** Un montant lisible : un nombre fini, positif ou nul ; sinon `sinon`. */
const montant = (x, sinon) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : sinon);

/**
 * Le coût d'une session pour v2/src/session/claude.ts (lire) : `fin`, son dernier result. Sans lui (session tuée), l'estimation de tous ses
 * messages ; avec lui, son total_cost_usd plus l'estimation des messages venus après (un tour coupé). `estime` : une part est estimée.
 * `passe` (L1234) : les pièces dont coutDePasse tire le coût de la passe (total cumulé, estimations, usage confirmé, preuve de suite).
 */
export function coutDeSession(stdout, fin) {
  const c = coutEstime(stdout, { apresResult: !!fin }), tout = fin ? coutEstime(stdout) : c;
  const modeles = [...new Set(messagesDuFlux(stdout, false).messages.map((m) => String(m.modele ?? '?')))]; // tous, tour coupé compris : un seul, ou rien n'est confirmé
  const r = fin ? resultsDeLaPasse(stdout, modeles) : { confirme: null, suite: false };
  const passe = { total: montant(fin?.total_cost_usd, null), hors: c.usd,
    avant: { usd: tout.usd - c.usd, sur: tout.messages > c.messages && tout.inconnus.length === 0 }, confirme: r.confirme, suite: r.suite };
  return { cout: (fin?.total_cost_usd ?? 0) + c.usd, passe, ...(c.messages ? { estime: { inconnus: c.inconnus } } : {}) };
}

/**
 * L1234 (issue #91) : ce qu'une passe a coûté, d'après `passe` (celle de coutDeSession) et le relevé de sa session (`releve`, celui de la passe
 * précédente de la même session, ou rien). total_cost_usd est cumulé depuis le début de la session, reprises par --resume comprises : on ajoute
 * l'écart au relevé, jamais le total (L300 : 43,07 $ notés pour ≈ 14,6 $). Le relevé : `total`, le dernier total_cost_usd lu ; `estime`, ce
 * qui a été compté depuis par estimation (tours coupés avant leur result), que le total suivant peut déjà contenir ou non.
 * Trois lectures du total possibles : suite comprenant les tours coupés (total − relevé − estimé), suite sans eux (total − relevé), compteur reparti
 * de zéro (le total entier ; seul possible quand le total baisse). Une lecture négative de plus d'un millionième de dollar est écartée ; au-dessus,
 * c'est l'arrondi flottant (10,1 − 10 − 0,1 = −3,6e-16, revue L1234) : elle vaut 0.
 * Entre les deux suites (2e revue) : la plus proche de ce que la passe a dépensé, lu dans l'usage de ses result (`confirme`) ou, sans lui, dans
 * l'estimation de ses messages quand ils ont tous un tarif ; à égale distance ou sans mesure, la plus cumulative. Un tour coupé absent du cumul
 * suivant n'est donc plus retranché quand l'usage confirme l'écart entier (0,00226 $ et non 0,00126 $).
 * Compteur reparti de zéro (2e revue) : jamais quand les jetons cumulés prouvent la suite (`suite`) ; sinon seulement quand la mesure dépasse la
 * suite retenue de plus d'un quart (MARGE_REPARTI : une estimation 3 % trop haute, 8,24 $ pour 8 $, ne dit rien) et fait au moins les trois quarts
 * du chemin vers le total (4,30 $ entre 4 $ et 4,50 $ garde la suite). claude -p --resume garde son total (docs/v2/banc.md) : la suite est la
 * lecture par défaut. `hors` : l'estimation des messages hors de tout result, toujours ajoutée. Rend le coût de la passe et le relevé neuf.
 */
const ARRONDI_USD = 1e-6, MARGE_REPARTI = 0.25;
export function coutDePasse(passe, releve) {
  const prec = { total: montant(releve?.total, 0), estime: montant(releve?.estime, 0) }, hors = montant(passe.hors, 0), t = montant(passe.total, null);
  if (t == null) return { cout: hors, releve: { total: prec.total, estime: prec.estime + hors } };
  const mesure = montant(passe.confirme, null) ?? (passe.avant?.sur ? montant(passe.avant.usd, null) : null);
  const suites = [t - prec.total - prec.estime, t - prec.total].filter((x) => x >= -ARRONDI_USD).map((x) => Math.max(0, x));
  const proche = (a, b) => (Math.abs(b - mesure) < Math.abs(a - mesure) ? b : a);
  const s = !suites.length ? t : mesure == null ? suites[0] : suites.reduce(proche);
  const reparti = !passe.suite && mesure != null && t > s && mesure > s * (1 + MARGE_REPARTI) && mesure >= s + 0.75 * (t - s);
  return { cout: (reparti ? t : s) + hors, releve: { total: t, estime: hors } };
}

/**
 * run.ts : ajoute à l'état `e` le coût de la passe de la session `cle` et garde son relevé dans `e.cout_sessions` (par id de session). `reprise` :
 * l'id de la session avant la passe (celui passé à --resume, ou celui donné à une session neuve, qui n'a pas de relevé). Si le result porte un autre id (`cle`) qui n'a pas encore de relevé et que ses
 * jetons cumulés dépassent ceux de la passe (`passe.suite` : le compteur n'est pas reparti), le relevé de la session reprise sert et suit la
 * session sous son id neuf : sans cela la passe compterait le total entier. Sans cette preuve, un id neuf compte entier, comme une session neuve.
 */
export function noterCoutDePasse(e, passe, cle, reprise) {
  const releves = e.cout_sessions ?? {}, lu = (k) => (typeof k === 'string' && Object.hasOwn(releves, k) ? releves[k] : undefined);
  const herite = passe.suite === true && lu(cle) === undefined && reprise !== cle && lu(reprise) !== undefined;
  const c = coutDePasse(passe, herite ? lu(reprise) : lu(cle));
  const suivants = Object.fromEntries([...Object.entries(releves).filter(([k]) => k !== cle && !(herite && k === reprise)), [cle, c.releve]]);
  e.cout_sessions = suivants;
  e.cout_usd += c.cout;
  return c.cout;
}

/** La ligne du journal d'une session arrêtée dont une part du coût est estimée ; null sinon. */
export function ligneCoutEstime(stdout) {
  const fin = coutEstime(stdout).result, c = coutEstime(stdout, { apresResult: fin });
  if (!c.messages) return null;
  const inconnus = c.inconnus.length ? ` ; modèle(s) sans tarif, non compté(s) : ${c.inconnus.join(', ')}` : '';
  return `coût de la session arrêtée${fin ? ' après son dernier result' : ''}, estimé d'après les jetons de ${c.messages} message(s) : ${c.usd.toFixed(2)} $${inconnus}`;
}
