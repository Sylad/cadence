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
// Revue de L1086 : une capture ratée par CDP (l'app hors de vue d'un Chrome distant, le lien tombé) ou un canvas vide y est reprise une fois en SwiftShader ;
// « dessiné » se lit sur le PNG écrit lui-même, aux seuls points où le canvas est au premier plan ; une capture n'en écrase jamais une autre (préfixe suivant).
//
// Codes : 0 captures écrites ; 2 option illisible ; 3 aucun Chromium avec WebGL ; 4 l'app ne répond pas (ou s'arrête) ; 5 page ou capture en échec.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeSync } from 'node:fs';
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

/** Un préfixe neuf dans `sortie` : son journal `<préfixe>-app.log` créé en exclusif (deux recettes lancées ensemble n'ont jamais le même) et aucune capture
 * `<préfixe>-<largeur>.png` déjà là ; sinon `<nom>-2`, `<nom>-3`… Rend { prefixe, journal, fd } (fd : le journal, ouvert). */
export function reserverNom(sortie, nom, largeurs) {
  for (let n = 1; ; n++) {
    const prefixe = n === 1 ? nom : `${nom}-${n}`, journal = join(sortie, `${prefixe}-app.log`);
    let fd;
    try { fd = openSync(journal, 'wx'); } catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    if (!largeurs.some((l) => existsSync(join(sortie, `${prefixe}-${l}.png`)))) return { prefixe, journal, fd };
    closeSync(fd); unlinkSync(journal); // captures d'une recette d'avant le journal exclusif : préfixe suivant
  }
}

/** L'app servie dans son propre groupe de processus (arrêté d'un coup, `arreter`), sortie dans le journal ouvert `fd` (fermé ici). */
function servir(commande, cwd, port, fd) {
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

/** Pour chaque canvas visible, les points (CSS, tous les PAS px, dans la fenêtre) où lui seul est au premier plan, lui et ses voisins à MARGE px :
 * ni contrôle, ni fiche, ni ombre portée d'une fiche ne comptent pour un dessin. Mesuré juste avant la capture. */
const PAS = 8, MARGE = 32, ECART = 8;
const zonesCanvas = (page) => page.evaluate(([pas, marge]) => [...document.querySelectorAll('canvas')].flatMap((c) => {
  const r = c.getBoundingClientRect(), dessus = (x, y) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y) === c, pts = [];
  if (r.width < 2 || r.height < 2) return [];
  for (let y = Math.max(0, r.top) + pas / 2; y < Math.min(innerHeight, r.bottom); y += pas) {
    for (let x = Math.max(0, r.left) + pas / 2; x < Math.min(innerWidth, r.right) && pts.length < 30_000; x += pas)
      if (dessus(x, y) && dessus(x - marge, y) && dessus(x + marge, y) && dessus(x, y - marge) && dessus(x, y + marge)) pts.push([Math.floor(x), Math.floor(y)]);
  }
  return [{ taille: `${Math.round(r.width)}×${Math.round(r.height)}`, pts }];
}), [PAS, MARGE]);

/** Couleurs nettement distinctes (écart de plus de ECART sur un canal ; 256 au plus) du PNG écrit, aux points de chaque zone : 0 = canvas couvert, 1 = uniforme,
 * rien n'y est dessiné ; la traîne d'une ombre portée au-delà de MARGE (un ou deux niveaux) ne compte pas pour un dessin. Décodé dans une page vierge
 * (la CSP de l'app ne bloque pas l'image), ouverte après la capture : la page de l'app n'est jamais passée en arrière-plan avant elle. */
async function couleurs(contexte, png, zones, largeur) {
  const vierge = await contexte.newPage();
  try {
    return await vierge.evaluate(async ({ src, zones, largeur, ecart }) => { const i = new Image(); i.src = src; await i.decode(); const k = document.createElement('canvas'); k.width = i.width; k.height = i.height;
      const g = k.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, k.width, k.height).data, e = i.width / largeur;
      return zones.map((z) => {
        const vues = [];
        for (const [x, y] of z.pts) {
          const p = (Math.floor(y * e) * k.width + Math.floor(x * e)) * 4, c = [d[p], d[p + 1], d[p + 2]];
          if (!vues.some((v) => v.every((n, j) => Math.abs(n - c[j]) <= ecart)) && vues.push(c) >= 256) break;
        }
        return vues.length;
      });
    }, { src: `data:image/png;base64,${png.toString('base64')}`, zones, largeur, ecart: ECART });
  } finally { await vierge.close(); }
}

const decrireCanvas = (taille, n) => (n > 1 ? ` · canvas ${taille} dessiné (${n}${n >= 256 ? '+' : ''} couleurs)`
  : n === 1 ? ` · ⚠ canvas ${taille} uniforme : rien n'y est dessiné` : ` · ⚠ canvas ${taille} couvert : rien de lui n'est visible sur la capture`);
const depuis = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`;

/** Une capture par largeur : { lignes, vides (canvas non dessinés), echec (la raison, ou null) }. Rien n'est écrit sur la sortie : `main` décide d'abord du repli. */
async function capturer(navigateur, url, o, sortie, cwd) {
  const etapes = o.etapes ? (await import(pathToFileURL(resolve(cwd, o.etapes)).href)).default : null, lignes = [];
  let vides = 0;
  for (const largeur of o.largeurs) {
    let contexte = null;
    try {
      contexte = await navigateur.newContext({ viewport: { width: largeur, height: largeur < 600 ? 844 : o.hauteur } });
      const page = await contexte.newPage();
      await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
      if (o.attendre) {
        await page.waitForSelector(o.attendre, { state: 'visible', timeout: 60_000 }).catch(async (e) => {
          if (!(await page.$(o.attendre).catch(() => null))) throw e;
          throw new Error(`--attendre « ${o.attendre} » est dans la page mais n'y devient jamais visible (le body d'une carte plein écran ne l'est jamais) : `
            + 'attends un élément visible, ou --etapes avec page.waitForSelector(…, { state: \'attached\' })');
        });
      }
      if (etapes) await etapes(page, { largeur });
      await page.waitForTimeout(o.pause);
      const f = join(sortie, `${o.nom}-${largeur}.png`), zones = await zonesCanvas(page), png = await page.screenshot({ path: f });
      const n = zones.length ? await couleurs(contexte, png, zones, largeur) : [];
      vides += n.filter((x) => x <= 1).length;
      lignes.push(`ecran : ${f}${zones.map((z, i) => decrireCanvas(z.taille, n[i])).join('')}`);
    } catch (e) { return { lignes, vides, echec: `${largeur} px en échec : ${ligne1(e)}` }; } finally { await contexte?.close().catch(() => {}); }
  }
  return { lignes, vides, echec: null };
}

const ligneNavigateur = (l) => `ecran : ${l.cdp ? l.chemin : `Chromium sans tête de ${l.chemin}`}, WebGL ${l.renderer}${l.essais?.length ? ` (avant : ${l.essais.join(' ; ')})` : ''}`;

/** La recette : sert l'app, lance Chromium avec WebGL logiciel, capture à chaque largeur, arrête tout. Rend le code de sortie. */
export async function main(argv, { env = process.env, cwd = process.cwd(), out = console.log, chemins, ici = ICI } = {}) {
  let o;
  try { o = lireOptions(argv, existsSync(join(ici, 'ecran.json')) ? JSON.parse(readFileSync(join(ici, 'ecran.json'), 'utf8')) : {}); } catch (e) { out(`ecran : ${ligne1(e)}`); return 2; }
  const sortie = resolve(cwd, o.sortie ?? ici), t0 = Date.now(), port = Number(env.CADENCE_PORT) || await portLibre(), p = (t) => t.replaceAll('{{PORT}}', String(port));
  const url = new URL((o.chemin ?? '').replace(/^\//, ''), p(o.url)).href;
  mkdirSync(sortie, { recursive: true });
  const { prefixe, journal, fd } = reserverNom(sortie, o.nom, o.largeurs);
  o = { ...o, nom: prefixe };
  if (!o.commande) { writeSync(fd, `aucune commande : la recette n'a pas servi l'app, elle a regardé ${url}\n`); closeSync(fd); }
  const app = o.commande ? servir(p(o.commande), resolve(cwd, o.dossier ?? '.'), port, fd) : null;
  const tous = chemins ?? cheminsPlaywright(cwd, env, processus(), cachesNpx(env.HOME));
  let lance = null;
  try {
    if (app) out(`ecran : app servie sur le port ${port} (journal ${journal}) : ${p(o.commande)}`);
    const attente = await attendreUrl(url, o.delai, app?.etat);
    if (attente) { out(`ecran : ${attente}${app ? ` ; voir ${journal}` : ''}`); return 4; }
    out(`ecran : ${url} répond (${depuis(t0)})`);
    lance = await lancerWebgl(tous, ARGS_WEBGL, o.cdp ?? env.CADENCE_CDP);
    if (!lance.navigateur) { out(`ecran : aucun Chromium avec WebGL ; essayés : ${lance.essais.join(' ; ') || 'aucun paquet Playwright trouvé'} (CADENCE_PLAYWRIGHT=<dossier du paquet playwright>)`); return 3; }
    let r = await capturer(lance.navigateur, url, o, sortie, cwd);
    if (lance.cdp && (r.echec || r.vides)) { // revue L1086 : un Chrome joint qui ne voit pas l'app, perd le lien ou ne dessine pas : une reprise en SwiftShader, mêmes fichiers
      const ecarte = `${lance.chemin} : écarté après sa capture (${r.echec ?? `${r.vides} canvas non dessiné${r.vides > 1 ? 's' : ''}`})`;
      await lance.navigateur.close().catch(() => {});
      const repli = await lancerWebgl(tous, ARGS_WEBGL);
      if (repli.navigateur) {
        for (const l of o.largeurs) rmSync(join(sortie, `${o.nom}-${l}.png`), { force: true }); // rien du Chrome écarté ne reste sous un nom que la reprise n'écrit pas
        lance = { ...repli, essais: [ecarte, ...(repli.essais ?? [])] }; r = await capturer(lance.navigateur, url, o, sortie, cwd);
      }
      else { out(ligneNavigateur(lance)); lance = null; r.lignes.push(`ecran : ${ecarte}, et aucun Chromium sans tête avec WebGL pour la reprendre (${repli.essais.join(' ; ') || 'aucun paquet Playwright'})`); }
    }
    if (lance) out(ligneNavigateur(lance));
    r.lignes.forEach((l) => out(l));
    if (r.echec) { out(`ecran : ${r.echec}`); return 5; }
    out(`ecran : fini en ${depuis(t0)} ; regarde les images (outil Read)`);
    return 0;
  } finally {
    await lance?.navigateur?.close().catch(() => {});
    app?.arreter();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) process.exitCode = await main(process.argv.slice(2));
