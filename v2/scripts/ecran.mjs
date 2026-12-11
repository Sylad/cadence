#!/usr/bin/env node
// L993 : recette d'écran du banc. Les deux bras perdaient 190 à 710 s par étape à faire marcher Playwright sur le globe WebGL d'AetherWX
// (diagnostic du 02-12 : sondes écrites à la main, essais --disable-webgl, swiftshader, --disable-gpu, headless:false). Le banc copie ce fichier,
// seul, dans <clone>.captures/ de chaque bras d'une étape visible (v2/src/bench/ecran.ts), avec ecran.json (l'app déclarée par la clé `ecran:`
// du banc ou de la séquence), et met le même paragraphe au brief des deux bras. Il ne dépend que de Node et d'un paquet Playwright de la machine.
//
//   node <clone>.captures/ecran.mjs [--commande "<cmd, {{PORT}}>"] [--url http://127.0.0.1:{{PORT}}/] [--dossier <dir>] [--chemin /page]
//        [--largeurs 1440,390] [--hauteur 900] [--attendre <sélecteur>] [--pause <ms>] [--etapes <f.mjs>] [--nom <préfixe>] [--sortie <dir>] [--delai <s>]
//        [--cdp http://127.0.0.1:9222]
//
// L1086 : la même recette est posée à côté de chaque copie jugée (<passe>/X.captures/ecran.mjs, sans ecran.json : le juge donne la commande de la
// section Écran de mesure.md). --cdp (ou CADENCE_CDP) essaie d'abord un Chrome déjà ouvert de la machine, par CDP (Chrome lancé avec
// --remote-debugging-port), puis Chromium sans tête en SwiftShader ; chacun n'est gardé que si WebGL y marche, et la sortie dit lequel a servi.
//
// Codes : 0 captures écrites ; 2 option illisible ; 3 aucun Chromium avec WebGL ; 4 l'app ne répond pas (ou s'arrête) ; 5 page ou capture en échec.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Rendu WebGL logiciel : ANGLE sur SwiftShader, forcé, jamais le GPU de la machine (sous WSL il ne rend aucune image). --use-gl=disabled coupe WebGL. */
export const ARGS_WEBGL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const PAQUETS = ['playwright', 'playwright-core', '@playwright/test'];
const OPTIONS = ['commande', 'url', 'dossier', 'chemin', 'largeurs', 'hauteur', 'attendre', 'pause', 'etapes', 'nom', 'sortie', 'delai', 'cdp'];
const ICI = dirname(new URL(import.meta.url).pathname);

/** Où chercher Playwright, dans l'ordre : CADENCE_PLAYWRIGHT, le dépôt et ses sous-dossiers directs (frontend/…), le serveur MCP Playwright en cours, le cache npx. */
export function cheminsPlaywright(depot, env, processus, caches) {
  const sous = existsSync(depot) ? readdirSync(depot, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => join(depot, e.name)) : [];
  const mcp = processus.flatMap((l) => { const m = /(\S+)\/node_modules\/\.bin\/playwright-mcp/.exec(l); return m ? [join(m[1], 'node_modules', 'playwright')] : []; });
  return [...new Set([...(env.CADENCE_PLAYWRIGHT ? [env.CADENCE_PLAYWRIGHT] : []), ...[depot, ...sous].flatMap((d) => PAQUETS.map((p) => join(d, 'node_modules', p))), ...mcp, ...caches])];
}

function cachesNpx(home) {
  const d = join(home || '/', '.npm', '_npx');
  return existsSync(d) ? readdirSync(d).map((x) => join(d, x, 'node_modules', 'playwright')).filter((p) => existsSync(p)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs) : [];
}
const processus = () => { try { return execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n'); } catch { return []; } };
const ligne1 = (e) => String(e?.message ?? e).split('\n')[0];

/** Le moteur de rendu WebGL d'une page neuve, ou null sans WebGL. */
async function rendererWebgl(navigateur) {
  const page = await navigateur.newPage();
  try {
    return await page.evaluate(() => { const c = document.createElement('canvas'), g = c.getContext('webgl2') || c.getContext('webgl'); if (!g) return null;
      const i = g.getExtension('WEBGL_debug_renderer_info'); return String(i ? g.getParameter(i.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)); });
  } finally { await page.close(); }
}

/** Le premier navigateur avec WebGL : avec `cdp`, le Chrome déjà ouvert à cette adresse (connectOverCDP, `chemin` = « Chrome par CDP <url> »),
 * puis le premier Chromium qui se lance avec `args`, paquet par paquet : { navigateur, chemin, renderer } ; sinon { essais } (ce qui a échoué, et pourquoi). */
export async function lancerWebgl(chemins, args = ARGS_WEBGL, cdp) {
  const essais = [], paquets = [];
  for (const chemin of chemins.filter((c) => existsSync(c))) {
    try { paquets.push({ chemin, pw: createRequire(join(resolve(chemin), 'package.json'))(resolve(chemin)) }); } catch (e) { essais.push(`${chemin} : illisible (${ligne1(e)})`); }
  }
  if (cdp) {
    const pw = paquets.find((x) => x.pw.chromium?.connectOverCDP)?.pw, nom = `Chrome par CDP ${cdp}`;
    const navigateur = pw ? await pw.chromium.connectOverCDP(cdp, { timeout: 15_000 }).catch((e) => { essais.push(`${nom} : injoignable (${ligne1(e)})`); return null; })
      : (essais.push(`${nom} : aucun paquet Playwright pour s'y connecter`), null);
    const renderer = navigateur ? await rendererWebgl(navigateur).catch(() => null) : null;
    if (renderer) return { navigateur, chemin: nom, renderer, cdp: true }; // contexte neuf par capture : rien du profil de ce Chrome n'est lu
    if (navigateur) { essais.push(`${nom} : joint, mais sans WebGL`); await navigateur.close().catch(() => {}); }
  }
  for (const { chemin, pw } of paquets) {
    const navigateur = await pw.chromium?.launch({ headless: true, args }).catch((e) => { essais.push(`${chemin} : Chromium ne se lance pas (${ligne1(e)})`); return null; });
    if (!navigateur) continue;
    const renderer = await rendererWebgl(navigateur).catch(() => null);
    if (renderer) return { navigateur, chemin, renderer, ...(essais.length ? { essais } : {}) };
    essais.push(`${chemin} : Chromium lancé, mais sans WebGL`);
    await navigateur.close().catch(() => {});
  }
  return { essais };
}

const portLibre = () => new Promise((ok, ko) => { const s = createServer(); s.on('error', ko); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/** Options : ligne de commande, par-dessus ecran.json posé à côté du script par le banc. */
export function lireOptions(argv, defauts = {}) {
  const o = { largeurs: [1440, 390], hauteur: 900, pause: 2000, nom: 'ecran', delai: 180, ...defauts };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i].replace(/^--/, ''), v = argv[i + 1];
    if (!argv[i].startsWith('--') || !OPTIONS.includes(k)) throw new Error(`option inconnue : ${argv[i]} (${OPTIONS.map((x) => `--${x}`).join(', ')})`);
    if (v === undefined) throw new Error(`--${k} sans valeur`);
    o[k] = k === 'largeurs' ? v.split(',').map(Number) : ['hauteur', 'pause', 'delai'].includes(k) ? Number(v) : v;
  }
  if (!o.url) throw new Error('aucune url : --url http://127.0.0.1:{{PORT}}/ (et --commande qui sert l\'app), ou la clé ecran: du banc');
  if (!o.largeurs.length || o.largeurs.some((l) => !Number.isInteger(l) || l < 200)) throw new Error('--largeurs : entiers ≥ 200 séparés par des virgules (1440,390)');
  return o;
}

/** L'app servie dans son propre groupe de processus (arrêté d'un coup, `arreter`), sortie dans `journal`. */
function servir(commande, cwd, port, journal) {
  const fd = openSync(journal, 'w');
  const enfant = spawn('bash', ['-c', commande], { cwd, detached: true, stdio: ['ignore', fd, fd], env: { ...process.env, PORT: String(port) } });
  closeSync(fd);
  const etat = { fini: null };
  enfant.on('exit', (code, signal) => { etat.fini = signal ?? `code ${code}`; });
  return { etat, arreter: () => { try { process.kill(-enfant.pid, 'SIGTERM'); } catch { /* déjà parti */ } } };
}

/** Attend que l'url réponde (statut < 500) ; null quand elle répond, sinon la raison (délai, app arrêtée). */
async function attendreUrl(url, delaiS, etat) {
  const fin = Date.now() + delaiS * 1000;
  while (Date.now() < fin) {
    if (etat?.fini) return `l'app s'est arrêtée (${etat.fini}) avant de répondre`;
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) }).then((x) => x.status, () => 0);
    if (r && r < 500) return null;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  return `${url} ne répond pas après ${delaiS} s`;
}

/** Couleurs (échantillonnées, 256 au plus) de chaque canvas visible : 1 = uniforme, rien n'y est dessiné. */
async function canvasDessines(page) {
  const out = [], vierge = await page.context().newPage(); // page vierge : la CSP de l'app ne bloque pas l'image décodée
  try {
    for (const c of await page.$$('canvas')) {
      const b = await c.boundingBox();
      if (!b || b.width < 2 || b.height < 2) continue;
      const png = await c.screenshot();
      const couleurs = await vierge.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); const k = document.createElement('canvas'); k.width = i.width; k.height = i.height;
        const g = k.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, k.width, k.height).data, s = new Set();
        for (let p = 0; p < d.length && s.size < 256; p += 4 * 7) s.add((d[p] << 16) | (d[p + 1] << 8) | d[p + 2]); return s.size; }, `data:image/png;base64,${png.toString('base64')}`);
      out.push({ taille: `${Math.round(b.width)}×${Math.round(b.height)}`, couleurs });
    }
  } finally { await vierge.close(); }
  return out;
}

const decrireCanvas = (c) => (c.couleurs > 1 ? ` · canvas ${c.taille} dessiné (${c.couleurs}${c.couleurs >= 256 ? '+' : ''} couleurs)` : ` · ⚠ canvas ${c.taille} uniforme : rien n'y est dessiné`);
const depuis = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`;

/** Une capture par largeur ; null quand tout est écrit, sinon la raison. */
async function capturer(navigateur, url, o, sortie, out, cwd) {
  const etapes = o.etapes ? (await import(pathToFileURL(resolve(cwd, o.etapes)).href)).default : null;
  for (const largeur of o.largeurs) {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: largeur < 600 ? 844 : o.hauteur } }), page = await contexte.newPage();
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
      if (o.attendre) await page.waitForSelector(o.attendre, { state: 'visible', timeout: 60_000 });
      if (etapes) await etapes(page, { largeur });
      await page.waitForTimeout(o.pause);
      const f = join(sortie, `${o.nom}-${largeur}.png`);
      await page.screenshot({ path: f });
      out(`ecran : ${f}${(await canvasDessines(page)).map(decrireCanvas).join('')}`);
    } catch (e) { return `${largeur} px en échec : ${ligne1(e)}`; } finally { await contexte.close(); }
  }
  return null;
}

/** La recette : sert l'app, lance Chromium avec WebGL logiciel, capture à chaque largeur, arrête tout. Rend le code de sortie. */
export async function main(argv, { env = process.env, cwd = process.cwd(), out = console.log, chemins, ici = ICI } = {}) {
  let o;
  try { o = lireOptions(argv, existsSync(join(ici, 'ecran.json')) ? JSON.parse(readFileSync(join(ici, 'ecran.json'), 'utf8')) : {}); } catch (e) { out(`ecran : ${ligne1(e)}`); return 2; }
  const sortie = resolve(cwd, o.sortie ?? ici), t0 = Date.now(), port = Number(env.CADENCE_PORT) || await portLibre(), p = (t) => t.replaceAll('{{PORT}}', String(port));
  const url = new URL((o.chemin ?? '').replace(/^\//, ''), p(o.url)).href, journal = join(sortie, `${o.nom}-app.log`);
  mkdirSync(sortie, { recursive: true });
  const app = o.commande ? servir(p(o.commande), resolve(cwd, o.dossier ?? '.'), port, journal) : null;
  let lance = null;
  try {
    if (app) out(`ecran : app servie sur le port ${port} (journal ${journal}) : ${p(o.commande)}`);
    const attente = await attendreUrl(url, o.delai, app?.etat);
    if (attente) { out(`ecran : ${attente}${app ? ` ; voir ${journal}` : ''}`); return 4; }
    out(`ecran : ${url} répond (${depuis(t0)})`);
    lance = await lancerWebgl(chemins ?? cheminsPlaywright(cwd, env, processus(), cachesNpx(env.HOME)), ARGS_WEBGL, o.cdp ?? env.CADENCE_CDP);
    if (!lance.navigateur) { out(`ecran : aucun Chromium avec WebGL ; essayés : ${lance.essais.join(' ; ') || 'aucun paquet Playwright trouvé'} (CADENCE_PLAYWRIGHT=<dossier du paquet playwright>)`); return 3; }
    out(`ecran : ${lance.cdp ? lance.chemin : `Chromium sans tête de ${lance.chemin}`}, WebGL ${lance.renderer}${lance.essais?.length ? ` (avant : ${lance.essais.join(' ; ')})` : ''}`);
    const echec = await capturer(lance.navigateur, url, o, sortie, out, cwd);
    if (echec) { out(`ecran : ${echec}`); return 5; }
    out(`ecran : fini en ${depuis(t0)} ; regarde les images (outil Read)`);
    return 0;
  } finally {
    await lance?.navigateur?.close().catch(() => {});
    app?.arreter();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) process.exitCode = await main(process.argv.slice(2));
