// L1126/t1 : un vrai navigateur piloté par le protocole de Chrome (CDP), sans Playwright : la page de la salle reçoit des vues poussées par le test,
// une à une, et le test lit ce qu'elle montre pendant et après chaque mouvement (positions, hauteurs, animations, mémoire).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { messageDeVie } from '../src/salle/salle-serveur.js';
import type { HistoireLot, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { removeTree } from './tmp-hygiene.js';

const PAGE = join(import.meta.dirname, '..', 'templates', 'salle');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.woff2': 'font/woff2' };

/** Le Chrome sans tête de la machine (CADENCE_CHROME, sinon celui du cache de Playwright) ; aucun : les tests qui en ont besoin sont sautés. */
const CHROME = process.env.CADENCE_CHROME
  ?? globSync(join(process.env.HOME ?? '', '.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell')).sort().at(-1);
export const AVEC_CHROME = !!CHROME && existsSync(CHROME);

/** Un serveur de la page : ses fichiers, et un flux /flux où le test pousse les vues qu'il veut. */
/**
 * L1347 : comme le vrai serveur, un événement « vie » toutes les 5 s sur le flux (`vieMs`), et `/histoire?lot=<clé>` d'après `histoires` (404 pour un
 * lot inconnu) : test/salle-jeu-fige.ts les donne toutes figées.
 */
export async function serveurDeVues(o: { histoires?: Record<string, HistoireLot>; vieMs?: number } = {}) {
  const clients = new Set<ServerResponse>();
  let derniere: VueSalle | null = null, coupe = false;
  const server = createServer((req, res) => {
    const chemin = (req.url ?? '/').split('?')[0]!.replace(/^\/+/, '').replace(/^(neuve\/)?$/, '$1index.html'); // L1349 : la page neuve sous /neuve/
    if (coupe) { req.socket.destroy(); return; } // serveur arrêté : la connexion tombe, le navigateur réessaie
    if (chemin === 'flux') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      if (derniere) res.write(`data: ${JSON.stringify(derniere)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (chemin === 'histoire') {
      const cle = new URL(req.url!, 'http://x').searchParams.get('lot') ?? '', h = Object.hasOwn(o.histoires ?? {}, cle) ? o.histoires![cle] : undefined;
      res.writeHead(h ? 200 : 404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(h ?? null));
      return;
    }
    if (chemin.includes('..') || !existsSync(join(PAGE, chemin))) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(chemin)] ?? 'application/octet-stream' });
    res.end(readFileSync(join(PAGE, chemin)));
  });
  const vie = setInterval(() => { if (derniere) for (const c of clients) c.write(messageDeVie(derniere)); }, o.vieMs ?? 5_000);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const a = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${a.port}/`,
    /** Le serveur tombe (flux coupé, connexions refusées) ; `retablir` le relève à la même adresse. */
    couper: () => { coupe = true; for (const c of clients) c.destroy(); clients.clear(); },
    retablir: () => { coupe = false; },
    pousser: (v: VueSalle) => { derniere = v; for (const c of clients) c.write(`data: ${JSON.stringify(v)}\n\n`); },
    fermer: () => new Promise<void>((ok) => { clearInterval(vie); for (const c of clients) c.end(); server.close(() => ok()); }),
  };
}

interface Reponse { id?: number; result?: { result?: { value?: unknown; description?: string }; exceptionDetails?: { text: string; exception?: { description?: string } } } & Record<string, unknown>; error?: { message: string } }

/**
 * L'environnement du Chrome des tests : celui de la suite, avec `NODEVICE_SELECT=1` (L1021, docs/mesures/captures-playwright-2026-12-02.md) : sans elle, la
 * couche Vulkan device_select de Mesa ouvre l'affichage de WSLg ; quand il ne répond pas, le processus GPU attend et la page n'a pas rendu sa première
 * vue en 5 s (porte de L1090 rouge le 12-12, rejeu seul compris, verte dans une session qui posait la variable).
 */
export const envChrome = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => ({ ...env, NODEVICE_SELECT: '1' });
/**
 * Le profil d'un Chrome retiré après sa fermeture (L1273). Tué par SIGKILL, Chrome laisse ses processus fils (GPU, utilitaires) écrire
 * encore un instant dans `Default/` : le supprimer sans attendre rendait « ENOTEMPTY: directory not empty, rmdir …/Default » (suite du 19-12).
 * On réessaie 2 s au plus, puis l'erreur dit ce qui reste.
 */
async function retirerProfil(profil: string): Promise<void> {
  for (let essai = 1; ; essai++) {
    try {
      removeTree(profil);
    } catch (e) {
      if (essai >= 40) throw e;
    }
    if (!existsSync(profil)) {
      await new Promise((ok) => setTimeout(ok, 150));
      if (!existsSync(profil)) return; // L1348 : un processus fils qui finit d'écrire recrée le dossier juste après sa suppression
    }
    if (essai >= 40) throw new Error(`profil de Chrome encore là après ${essai} suppressions : ${profil}`);
    await new Promise((ok) => setTimeout(ok, 50));
  }
}

/**
 * Un onglet de Chrome sans tête, de `largeur` × `hauteur` px, lancé avec `envChrome()`. Son profil vit autant que Chrome, pas que le test qui l'ouvre :
 * `fermer` le retire une fois Chrome sorti ; jamais fermé, il part au ménage de fin de fichier (tempDir partagé, L1273).
 * L1348 : `barres` garde les barres de défilement classiques (15 px de la largeur) ; `texte` est la taille de texte réglée dans le navigateur, en px.
 */
export async function navigateur(largeur: number, hauteur = 1400, o: { barres?: boolean; texte?: number } = {}) {
  const profil = realpathSync(tempDir({ partage: true }));
  const chrome: ChildProcess = spawn(CHROME!, ['--headless', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profil}`,
    ...(o.barres ? [] : ['--hide-scrollbars']), ...(o.texte ? [`--blink-settings=defaultFontSize=${o.texte}`] : []),
    `--window-size=${largeur},${hauteur}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: envChrome() });
  const port = await new Promise<string>((ok, ko) => {
    let err = '';
    const t = setTimeout(() => ko(new Error(`Chrome ne démarre pas : ${err}`)), 20_000);
    chrome.stderr!.on('data', (d: Buffer) => { err += String(d); const m = /DevTools listening on ws:\/\/[^:]+:(\d+)\//.exec(err); if (m) { clearTimeout(t); ok(m[1]!); } });
  });
  const cibles = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
  const ws = new WebSocket(cibles.find((c) => c.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; });
  let n = 0;
  const attentes = new Map<number, (r: Reponse) => void>();
  const ecoutes: ((method: string, params: Record<string, unknown>) => void)[] = [];
  ws.onmessage = (m) => { const r = JSON.parse(String(m.data)) as Reponse & { method?: string; params?: Record<string, unknown> }; if (r.method) for (const f of ecoutes) f(r.method, r.params ?? {}); if (r.id && attentes.has(r.id)) { attentes.get(r.id)!(r); attentes.delete(r.id); } };
  const envoyer = (method: string, params: Record<string, unknown> = {}) => new Promise<Reponse>((ok) => { const id = ++n; attentes.set(id, ok); ws.send(JSON.stringify({ id, method, params })); });
  await envoyer('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: false });
  return {
    /** Une commande du protocole de Chrome, et ce qu'il annonce de lui-même (`Network.requestWillBeSent`…) une fois son domaine ouvert (L1348). */
    envoyer, ecouter: (f: (method: string, params: Record<string, unknown>) => void) => { ecoutes.push(f); },
    aller: async (url: string) => { await envoyer('Page.enable'); await envoyer('Page.navigate', { url }); },
    /** Évalue une expression (une promesse est attendue) et rend sa valeur ; une exception lève avec son message. */
    eval: async <T>(expression: string): Promise<T> => {
      const r = await envoyer('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.error) throw new Error(r.error.message);
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
      return r.result?.result?.value as T;
    },
    /** La souris va en (x, y) : le survol (:hover) de la page suit, comme une vraie souris (L1189). */
    souris: async (x: number, y: number) => { await envoyer('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); },
    /** Un clic gauche en (x, y), appui puis relâche. */
    clic: async (x: number, y: number) => { for (const type of ['mousePressed', 'mouseReleased']) await envoyer('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); },
    /** Une touche du clavier (« Tab », « Escape », « Enter »), appui puis relâche, comme la frappe d'un humain : le focus et :focus-visible suivent. */
    touche: async (key: string, o: { shift?: boolean } = {}) => {
      const code = key === 'Tab' ? 9 : key === 'Escape' ? 27 : key === 'Enter' ? 13 : 0;
      for (const type of ['rawKeyDown', 'keyUp']) await envoyer('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, modifiers: o.shift ? 8 : 0 });
    },
    /** Les préférences du système que la page lit (`prefers-reduced-motion`…), comme si l'utilisateur les avait réglées (L1210). */
    media: (features: { name: string; value: string }[]) => envoyer('Emulation.setEmulatedMedia', { features }),
    largeur: (l: number, h = hauteur) => envoyer('Emulation.setDeviceMetricsOverride', { width: l, height: h, deviceScaleFactor: 1, mobile: false }),
    /** Le tas JavaScript de la page après un ramasse-miettes, en octets. */
    tas: async () => { await envoyer('HeapProfiler.collectGarbage'); return ((await envoyer('Runtime.getHeapUsage')).result as unknown as { usedSize: number }).usedSize; },
    /** Une capture PNG de la page entière, en base 64. */
    capture: async () => ((await envoyer('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).result as unknown as { data: string }).data,
    fermer: async () => { ws.close(); chrome.kill('SIGKILL'); await new Promise((ok) => chrome.once('exit', ok)); await retirerProfil(profil); },
  };
}

/** Une expression qui attend (au plus 5 s) que `cond` soit vraie dans la page. */
const quand = (cond: string) => `new Promise((ok, ko) => { const t0 = performance.now(); (function f() {
  if (${cond}) ok(true); else if (performance.now() - t0 > 5000) ko(new Error('attente : ${cond.replace(/'/g, '')}')); else requestAnimationFrame(f); })(); })`;

/**
 * L1301 : la valeur de `lecture` une fois les appareils et leurs traînées au repos (au plus 5 s), lue dans le même tour de script que ce constat.
 * Une position lue après un délai fixe, ou juste après une vue, est celle d'un trajet en cours : elle dépend de la vitesse de la machine.
 */
export const auRepos = (lecture: string) => `new Promise((ok, ko) => { let fini = false; const fin = setTimeout(() => { fini = true; ko(new Error('appareils encore en mouvement après 5 s')); }, 5000);
  (function f() { if (fini) return;
    if (['avions', 'trainees'].some((id) => document.getElementById(id)?.getAnimations({ subtree: true }).some((a) => a.playState === 'running'))) { requestAnimationFrame(f); return; }
    clearTimeout(fin); try { ok(${lecture}); } catch (e) { ko(e); } })(); })`;

/**
 * La page de la salle ouverte à `largeur` px sur un serveur de vues, sa première vue rendue ; `pousser` envoie une vue et attend son rendu.
 * `fermer` reçoit de quoi tout arrêter (le test le joue dans son afterEach).
 */
export async function pageDeVues(largeur: number, premiere: VueSalle, fermer: (() => Promise<void>)[]) {
  const s = await serveurDeVues();
  fermer.push(s.fermer);
  s.pousser(premiere);
  const n = await navigateur(largeur);
  fermer.push(n.fermer);
  await n.aller(s.url);
  await n.eval(quand(`document.fonts.status === 'loaded' && window.salleEtat && window.salleEtat().vues >= 1`));
  const pousser = async (v: VueSalle) => {
    const vues = await n.eval<number>('window.salleEtat().vues');
    s.pousser(v);
    await n.eval(quand(`window.salleEtat().vues > ${vues}`));
  };
  return { n, pousser, serveur: s };
}
