// Mesure de vitesse en vrai Chrome (L1013, D-53) : la partie Chrome DevTools Protocol de `cadence vitesse`.
// On se branche sur un Chrome à écran déjà lancé (`--remote-debugging-port`), déclaré par `vitesse.cdp` de cadence.yaml. Jamais de repli sur un
// Chromium sans tête : un point CDP injoignable, ou un Chrome sans tête (agent « HeadlessChrome », ou écran ou fenêtre de 0 × 0 lus dans un
// onglet), est refusé (la perf ne se juge pas en headless). Un Chrome perdu pendant la mesure lève `MesureImpossible` : rien n'est jugé.
// Le transport (fetch, WebSocket) est passé par l'appelant : les tests jouent un faux CDP, aucun test n'exige un vrai Chrome.

/**
 * Le profil réseau « 4G » : le « Slow 4G » de Lighthouse et des DevTools (lighthouse/core/config/constants.js, throttling.mobileSlow4G) en
 * réglage DevTools : RTT 150 ms × 3,75 = 562,5 ms de latence par requête, 1,6 Mbit/s × 0,9 en descente, 750 kbit/s × 0,9 en montée (octets/s pour CDP, arrondis).
 */
export const RESEAU_4G = Object.freeze({ offline: false, latency: 562.5, downloadThroughput: Math.round((1.6 * 1024 * 1024 * 0.9) / 8), uploadThroughput: Math.round((750 * 1024 * 0.9) / 8), connectionType: 'cellular4g' });
const SANS_RESEAU = Object.freeze({ offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

/** Le script posé avant chaque document : LCP, décalages de mise en page et événements d'interaction, gardés tels quels (le calcul est fait côté node). */
export const OBSERVATEUR = `(() => {
  const v = (window.__cadenceVitesse = { lcp: [], decalages: [], evenements: [] });
  const observer = (type, f, o = {}) => { try { new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type, buffered: true, ...o }); } catch {} };
  observer('largest-contentful-paint', (e) => v.lcp.push(e.startTime));
  observer('layout-shift', (e) => v.decalages.push({ valeur: e.value, debut: e.startTime, entree: e.hadRecentInput }));
  observer('event', (e) => e.interactionId && v.evenements.push({ id: e.interactionId, duree: e.duration, nom: e.name }), { durationThreshold: 16 });
  observer('first-input', (e) => v.evenements.push({ id: e.interactionId || -1, duree: e.duration, nom: e.name }));
})();`;

const TOUCHES = { Escape: 27, Enter: 13, Tab: 9, ' ': 32, Space: 32, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Backspace: 8 };
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
/** L'adresse sans ses « / » finaux. */
export function sansBarre(adresse) {
  let a = adresse;
  while (a.endsWith('/')) a = a.slice(0, -1);
  return a;
}
const cause = (e) => (e instanceof Error ? (e.cause instanceof Error ? `${e.message} : ${e.cause.message}` : e.message) : String(e));

/** Une erreur de refus : `cadence vitesse` sort en 2 avec ce message, sans rien mesurer. */
export class Refus extends Error {}
/** Le Chrome perdu pendant la mesure (onglet qui ne s'ouvre plus, WebSocket fermée, commande CDP en échec) : `cadence vitesse` sort en 2, rien n'est jugé ni gardé. */
export class MesureImpossible extends Error {}

async function lireJson(fetchFn, url, init) {
  const r = await fetchFn(url, { ...init, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/**
 * Ce que l'onglet dit de son navigateur : l'agent de la page, l'écran et la fenêtre. Un Chrome sans tête qui masque son agent (`--user-agent`)
 * se voit encore à un écran ou une fenêtre de 0 × 0. `navigator.webdriver` n'est pas lu : un Chrome à écran piloté par CDP ou par un outil
 * d'automatisation l'a aussi à vrai.
 */
export const SONDE = '({ agent: navigator.userAgent, ecran: [screen.width, screen.height], fenetre: [window.outerWidth, window.outerHeight] })';

/** La raison de juger « sans tête » ce que rend `SONDE` (et l'agent de /json/version), null pour un Chrome à écran. */
export function sansTete(agent, n) {
  if (/Headless/i.test(agent) || /Headless/i.test(String(n?.agent ?? ''))) return /Headless/i.test(agent) ? agent : String(n.agent);
  const nul = (d) => !Array.isArray(d) || !(d[0] > 0 && d[1] > 0);
  const dims = (d) => (Array.isArray(d) ? `${d[0]} × ${d[1]}` : 'inconnu');
  if (nul(n?.ecran)) return `écran de ${dims(n?.ecran)}`;
  if (nul(n?.fenetre)) return `fenêtre de ${dims(n?.fenetre)}`;
  return null;
}

/** Lit `SONDE` dans un onglet neuf, fermé ensuite. */
async function sonder(point, t) {
  const onglet = await ouvrirOnglet(point, t.fetch);
  const cdp = connecter(onglet.ws, t.WebSocket);
  try {
    return await evaluer(cdp, SONDE);
  } finally {
    cdp.fermer();
    await fermerOnglet(point, onglet.id, t.fetch);
  }
}

/**
 * Le Chrome derrière `point` (`/json/version`, puis `SONDE` dans un onglet) : `{ navigateur, agent }`. Refus (classe `Refus`) s'il ne répond pas
 * ou s'il tourne sans tête : on ne se rabat jamais sur un autre navigateur. `t` : le transport `{ fetch, WebSocket }`.
 */
export async function joindreChrome(point, t) {
  let v;
  try {
    v = await lireJson(t.fetch, `${sansBarre(point)}/json/version`);
  } catch (e) {
    throw new Refus(`aucun Chrome joignable par CDP à ${point} (${cause(e)}) : lancez un Chrome à écran avec --remote-debugging-port, ou ouvrez le tunnel vers sa machine ; aucune mesure, jamais de repli sur un Chromium sans tête`);
  }
  const agent = String(v?.['User-Agent'] ?? '');
  const navigateur = String(v?.Browser ?? 'Chrome');
  if (/Headless/i.test(navigateur)) throw new Refus(`le Chrome de ${point} tourne sans tête (${navigateur}) : la vitesse ne se mesure que dans un Chrome à écran ; aucune mesure`);
  let n = null;
  if (!/Headless/i.test(agent)) {
    try {
      n = await sonder(point, t);
    } catch (e) {
      throw new Refus(`le Chrome de ${point} a répondu à /json/version mais pas dans un onglet (${cause(e)}) : aucune mesure`);
    }
  }
  const raison = sansTete(agent, n);
  if (raison) throw new Refus(`le Chrome de ${point} tourne sans tête (${raison}) : la vitesse ne se mesure que dans un Chrome à écran ; aucune mesure`);
  return { navigateur, agent };
}

/** Un onglet neuf (`/json/new`, en PUT comme l'exige Chrome 111+) : `{ id, ws }`. */
export async function ouvrirOnglet(point, fetchFn) {
  const t = await lireJson(fetchFn, `${sansBarre(point)}/json/new?about:blank`, { method: 'PUT' });
  if (!t?.webSocketDebuggerUrl) throw new Error('onglet ouvert sans webSocketDebuggerUrl');
  return { id: t.id, ws: t.webSocketDebuggerUrl };
}

/** Ferme l'onglet ; une erreur est tue (l'onglet a pu se fermer seul). */
export async function fermerOnglet(point, id, fetchFn) {
  try { await fetchFn(`${sansBarre(point)}/json/close/${id}`, { signal: AbortSignal.timeout(5000) }); } catch { /* déjà fermé */ }
}

/**
 * Une session CDP sur une WebSocket : `send(méthode, params)`, `attendre(événement, ms)`, `fermer()`. Une fermeture de la socket (Chrome fermé,
 * onglet fermé) rejette les commandes et les attentes en cours, puis toutes les suivantes : rien ne pend.
 */
export function connecter(url, WebSocketCtor) {
  const ws = new WebSocketCtor(url);
  let n = 0;
  let coupure = null;
  const enCours = new Map();
  const guetteurs = [];
  const couper = (message) => {
    if (coupure) return;
    coupure = new Error(message);
    for (const { ko } of enCours.values()) ko(coupure);
    enCours.clear();
    for (const g of guetteurs.splice(0)) g.ko(coupure);
  };
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(String(m.data));
    if (d.id && enCours.has(d.id)) {
      const { ok, ko } = enCours.get(d.id);
      enCours.delete(d.id);
      if (d.error) ko(new Error(`${d.error.message} (${d.error.code})`)); else ok(d.result ?? {});
      return;
    }
    for (const g of guetteurs.filter((x) => x.evenement === d.method)) { guetteurs.splice(guetteurs.indexOf(g), 1); g.ok(d.params ?? {}); }
  });
  const ouverte = new Promise((ok, ko) => {
    ws.addEventListener('open', ok);
    ws.addEventListener('error', () => { ko(new Error(`WebSocket ${url} injoignable`)); couper(`WebSocket ${url} en erreur`); });
    ws.addEventListener('close', (e) => {
      couper(`WebSocket ${url} fermée${e?.code ? ` (code ${e.code})` : ''} : Chrome ou l'onglet s'est fermé`);
      ko(coupure);
    });
  });
  ouverte.catch(() => {}); // lue par send ; sans send, une socket jamais ouverte n'est pas une promesse rejetée orpheline
  return {
    async send(method, params = {}) {
      await ouverte;
      if (coupure) throw coupure;
      const id = ++n;
      return new Promise((ok, ko) => {
        enCours.set(id, { ok, ko });
        try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { enCours.delete(id); ko(e); }
      });
    },
    attendre(evenement, ms) {
      if (coupure) return Promise.reject(coupure);
      return new Promise((ok, ko) => {
        const g = { evenement, ok: (p) => { clearTimeout(t); ok(p); }, ko: (e) => { clearTimeout(t); ko(e); } };
        const t = setTimeout(() => { guetteurs.splice(guetteurs.indexOf(g), 1); ko(new Error(`${evenement} non reçu en ${ms} ms`)); }, ms);
        guetteurs.push(g);
      });
    },
    fermer() { try { ws.close(); } catch { /* déjà fermée */ } },
  };
}

/** Le ralentissement : CPU `cpu` fois plus lent, réseau 4G (ou aucun), cache coupé pour un chargement à froid. */
export async function ralentir(cdp, conditions) {
  await cdp.send('Network.enable');
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: conditions.cpu });
  await cdp.send('Network.emulateNetworkConditions', conditions.reseau === '4g' ? RESEAU_4G : SANS_RESEAU);
}

const CIBLES = (sel, n) => `(() => {
  const vus = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; });
  return vus.slice(0, ${n}).map((e) => { e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
})()`;

async function evaluer(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'exception');
  return r.result?.value;
}

/** Un clic de souris réel (Input.dispatchMouseEvent) : seul un événement de confiance porte un interactionId, donc compte pour l'INP. */
async function cliquer(cdp, { x, y }) {
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}

async function toucher(cdp, touche) {
  const code = TOUCHES[touche];
  const base = { key: touche === 'Space' ? ' ' : touche, ...(code ? { windowsVirtualKeyCode: code, nativeVirtualKeyCode: code } : {}) };
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(touche === 'Enter' ? { text: '\r' } : {}) });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

/** Joue les étapes de l'interaction ; rend ce qui n'a pas pu être joué (sélecteur sans élément visible), une ligne par manque. */
export async function jouer(cdp, etapes, pause = attendre) {
  const manques = [];
  for (const e of etapes) {
    if (e.type === 'attendre') { await pause(e.ms); continue; }
    if (e.type === 'touche') { await toucher(cdp, e.touche); continue; }
    const cibles = (await evaluer(cdp, CIBLES(e.sel, e.n))) ?? [];
    if (cibles.length < e.n) manques.push(`cliquer ${e.sel} : ${cibles.length} élément(s) visible(s) sur ${e.n}`);
    for (const c of cibles) { await cliquer(cdp, c); await pause(100); }
  }
  return manques;
}

const RELEVE = 'JSON.stringify(window.__cadenceVitesse ?? null)';

/**
 * Mesure une page dans l'onglet de `cdp` : ralentissement, observateur, navigation, attente du chargement puis `repos` ms, relevé du LCP (avant
 * toute interaction : le LCP s'arrête à la première), interaction déclarée, relevé des décalages et des interactions.
 * Rend les relevés bruts `{ lcp, decalages, evenements, manques, erreur? }` ; le calcul des métriques est dans scripts/vitesse.mjs.
 */
export async function mesurerPage(cdp, url, o, pause = attendre) {
  await ralentir(cdp, o);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: OBSERVATEUR });
  const charge = cdp.attendre('Page.loadEventFired', o.charge);
  charge.catch(() => {}); // attendue plus bas ; si la navigation lève avant (socket fermée), son rejet n'est pas orphelin
  const nav = await cdp.send('Page.navigate', { url });
  if (nav.errorText) return { erreur: `navigation refusée : ${nav.errorText}` };
  try { await charge; } catch (e) { return { erreur: `page non chargée : ${cause(e)}` }; }
  await pause(o.repos);
  const avant = JSON.parse((await evaluer(cdp, RELEVE)) ?? 'null');
  if (!avant) return { erreur: "l'observateur de performance n'a pas été posé dans la page" };
  const manques = o.etapes?.length ? await jouer(cdp, o.etapes, pause) : [];
  if (o.etapes?.length) await pause(1000);
  const apres = JSON.parse((await evaluer(cdp, RELEVE)) ?? 'null') ?? avant;
  return { lcp: avant.lcp, decalages: apres.decalages, evenements: apres.evenements, manques };
}

/**
 * Ouvre un onglet, mesure, ferme l'onglet (le ralentissement est propre à l'onglet : il part avec lui). Une page qui ne se charge pas est un
 * relevé `{ erreur }` (passe partielle) ; un Chrome perdu (onglet refusé, socket fermée, commande en échec) lève `MesureImpossible`.
 */
export async function mesurerDansOnglet(point, url, o, t) {
  let onglet;
  try {
    onglet = await ouvrirOnglet(point, t.fetch);
  } catch (e) {
    throw new MesureImpossible(`${url} : aucun onglet ouvert par ${point} (${cause(e)})`);
  }
  const cdp = connecter(onglet.ws, t.WebSocket);
  try {
    return await mesurerPage(cdp, url, o);
  } catch (e) {
    throw new MesureImpossible(`${url} : ${cause(e)}`);
  } finally {
    cdp.fermer();
    await fermerOnglet(point, onglet.id, t.fetch);
  }
}
