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
// Seconde revue (bd07e2a9) : « au premier plan » se mesure sur des pixels (le canvas repeint en noir puis en blanc après la capture), plus par elementFromPoint
// (qui ne voit pas un calque en pointer-events: none et exigeait 32 px de canvas autour de chaque point) ; un canvas caché ou hors de la fenêtre n'est pas jugé ;
// la reprise ne remplace une capture du Chrome joint que par une capture qui dessine au moins autant, largeur par largeur ; une page en erreur HTTP dans le
// navigateur alors que la recette la reçoit au même moment est un échec ; un échec de --etapes est nommé comme tel, un fichier --etapes illisible sort en code 2.
// Revue du 11-12 : à surface dessinée égale, la capture du Chrome joint reste (la surface ne dit pas ce qui est montré : la reprise doit dessiner plus pour
// la remplacer) ; la ligne du navigateur ne dit « écarté » que si aucune capture du Chrome joint n'est gardée, sinon « repris », avec les largeurs gardées.
//
// Codes : 0 captures écrites ; 2 option illisible ; 3 aucun Chromium avec WebGL ; 4 l'app ne répond pas (ou s'arrête) ; 5 page ou capture en échec.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeSync } from 'node:fs';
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

/**
 * L'environnement d'un Chromium sans tête : celui du processus sans DISPLAY ni WAYLAND_DISPLAY. Son processus GPU s'y connecte au premier contexte WebGL
 * quand ils sont là ; un serveur d'affichage qui n'accepte plus (le wayland-0 de WSLg, file pleine : porte du 12-12) le bloque dans connect(), et le
 * WebGL de la page ne répond plus jamais — la recette attendait sans fin. Sans tête, aucun affichage n'est lu : rien ne s'y perd.
 */
export function envSansAffichage(env = process.env) {
  const e = { ...env };
  delete e.DISPLAY;
  delete e.WAYLAND_DISPLAY;
  return e;
}

/** Ce qu'attend au plus la lecture du moteur WebGL d'un Chromium (ms) : au-delà, ce Chromium est dit bloqué et le paquet suivant est essayé. */
export const ATTENTE_WEBGL = 30_000;

/** Ce qu'attend au plus la fermeture d'un navigateur écarté (ms) : un Chromium bloqué ne répond pas non plus à `close()` (seconde revue L1094). */
export const ATTENTE_FERMETURE = 5_000;

/** Ferme `chose` (page, navigateur) sans attendre plus de `attente` ms ni lever ; rend false quand elle n'a pas répondu : la recette continue sans elle. */
async function fermer(chose, attente = ATTENTE_FERMETURE) {
  let minuteur;
  const borne = new Promise((ok) => { minuteur = setTimeout(() => ok(false), attente); });
  try { return await Promise.race([Promise.resolve().then(() => chose.close()).then(() => true, () => true), borne]); } finally { clearTimeout(minuteur); }
}
/** Ferme un navigateur écarté et rend ce qu'il faut en dire : rien, ou qu'il n'a pas répondu (son processus est peut-être resté). */
const fermerEcarte = async (navigateur, attente) => ((await fermer(navigateur, attente)) ? '' : ` ; fermeture sans réponse en ${attente / 1000} s, son processus est peut-être resté`);

/** Le moteur de rendu WebGL d'une page neuve, ou null sans WebGL ; une erreur quand la page ne répond pas en `attente` ms. */
async function rendererWebgl(navigateur, attente = ATTENTE_WEBGL) {
  let minuteur, page;
  const borne = new Promise((_, ko) => { minuteur = setTimeout(() => ko(new Error(`WebGL sans réponse en ${attente / 1000} s`)), attente); });
  borne.catch(() => {}); // newPage() en échec avant la borne : elle est retirée plus bas, sans rejet orphelin
  try {
    page = await Promise.race([navigateur.newPage(), borne]);
    return await Promise.race([borne, page.evaluate(() => { const c = document.createElement('canvas'), g = c.getContext('webgl2') || c.getContext('webgl'); if (!g) return null;
      const i = g.getExtension('WEBGL_debug_renderer_info'); return String(i ? g.getParameter(i.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)); })]);
  } finally { clearTimeout(minuteur); if (page) await fermer(page, 1000); }
}

/** Le premier navigateur avec WebGL : avec `cdp`, le Chrome déjà ouvert à cette adresse (connectOverCDP, `chemin` = « Chrome par CDP <url> »),
 * puis le premier Chromium qui se lance avec `args`, paquet par paquet : { navigateur, chemin, renderer } ; sinon { essais } (ce qui a échoué, et pourquoi). */
export async function lancerWebgl(chemins, args = ARGS_WEBGL, cdp, attente = ATTENTE_WEBGL, fermeture = ATTENTE_FERMETURE) {
  const essais = [], paquets = [];
  for (const chemin of chemins.filter((c) => existsSync(c))) {
    try { paquets.push({ chemin, pw: createRequire(join(resolve(chemin), 'package.json'))(resolve(chemin)) }); } catch (e) { essais.push(`${chemin} : illisible (${ligne1(e)})`); }
  }
  if (cdp) {
    const pw = paquets.find((x) => x.pw.chromium?.connectOverCDP)?.pw, nom = `Chrome par CDP ${cdp}`;
    const navigateur = pw ? await pw.chromium.connectOverCDP(cdp, { timeout: 15_000 }).catch((e) => { essais.push(`${nom} : injoignable (${ligne1(e)})`); return null; })
      : (essais.push(`${nom} : aucun paquet Playwright pour s'y connecter`), null);
    const renderer = navigateur ? await rendererWebgl(navigateur, attente).catch(() => null) : null;
    if (renderer) return { navigateur, chemin: nom, renderer, cdp: true }; // contexte neuf par capture : rien du profil de ce Chrome n'est lu
    if (navigateur) essais.push(`${nom} : joint, mais sans WebGL${await fermerEcarte(navigateur, fermeture)}`);
  }
  for (const { chemin, pw } of paquets) {
    const navigateur = await pw.chromium?.launch({ headless: true, args, env: envSansAffichage() })
      .catch((e) => { essais.push(`${chemin} : Chromium ne se lance pas (${ligne1(e)})`); return null; });
    if (!navigateur) continue;
    let bloque = null;
    const renderer = await rendererWebgl(navigateur, attente).catch((e) => { bloque = ligne1(e); return null; });
    if (renderer) return { navigateur, chemin, renderer, ...(essais.length ? { essais } : {}) };
    essais.push(`${chemin} : Chromium lancé, mais ${bloque ?? 'sans WebGL'}${await fermerEcarte(navigateur, fermeture)}`);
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

/** Les canvas de la page (2 px au moins), numérotés par `data-cadence-ecran` : taille, rectangle dans la fenêtre (px CSS), et `hors` quand la capture ne peut pas
 * le montrer — caché (visibility, opacity nulle) ou entièrement hors de la fenêtre : celui-là n'est pas jugé, il ne compte ni pour un dessin ni pour un vide. */
const PAS = 8, ECART = 8, CANVAS_MAX = 8, NOIR = 3, BLANC = 252;
const listerCanvas = (page) => page.evaluate(() => [...document.querySelectorAll('canvas')].flatMap((c, i) => {
  const r = c.getBoundingClientRect(), rect = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)];
  if (r.width < 2 || r.height < 2) return [];
  c.dataset.cadenceEcran = String(i);
  const cache = getComputedStyle(c).visibility !== 'visible' || c.checkVisibility?.({ checkOpacity: true, opacityProperty: true }) === false;
  return [{ i, taille: `${Math.round(r.width)}×${Math.round(r.height)}`, rect, hors: cache ? 'caché (visibility ou opacity)' : rect[2] - rect[0] < 1 || rect[3] - rect[1] < 1 ? 'hors de la fenêtre' : null }];
}));

/** Repeint le canvas `i` d'une couleur unie (`fond`), ou lui rend son style (`null`) : son image est sortie de sa boîte (object-position), seul son fond reste.
 * Aucune de ces propriétés ne change l'ordre d'empilement : ce qui était dessus reste dessus. */
const repeindre = (page, i, fond) => page.evaluate(([i, fond]) => {
  const c = document.querySelector(`canvas[data-cadence-ecran="${i}"]`);
  if (!c) return;
  if (fond === null) { c.style.cssText = c.dataset.cadenceStyle ?? ''; return; }
  c.dataset.cadenceStyle ??= c.style.cssText;
  for (const [k, v] of [['transition', 'none'], ['animation', 'none'], ['object-fit', 'none'], ['object-position', '99999px 99999px'], ['background', fond]]) c.style.setProperty(k, v, 'important');
}, [i, fond]);

/** Les deux masques d'un canvas, pris après la capture : la page avec ce canvas noir, puis blanc. Un pixel noir sur l'un et blanc sur l'autre est un pixel
 * où le canvas, et lui seul, est au premier plan — quoi que dise le hit-testing (calque en pointer-events: none, ombre portée, texte, voile translucide). */
async function masques(page, zones) {
  for (const z of zones.filter((x) => !x.hors).slice(0, CANVAS_MAX)) {
    try {
      await repeindre(page, z.i, '#000'); z.noir = (await page.screenshot()).toString('base64');
      await repeindre(page, z.i, '#fff'); z.blanc = (await page.screenshot()).toString('base64');
    } finally { await repeindre(page, z.i, null).catch(() => {}); }
  }
  for (const z of zones) if (!z.hors && !z.noir) z.hors = `non examiné (plus de ${CANVAS_MAX} canvas)`;
}

/** Pour chaque canvas jugé, [couleurs, points] : les couleurs nettement distinctes (écart de plus de ECART sur un canal ; 256 au plus) du PNG écrit, aux points
 * (tous les PAS px, plus serrés dans un petit canvas) où ses masques le disent au premier plan, et le nombre de ces points. 0 couleur = canvas couvert,
 * 1 = uniforme, rien n'y est dessiné. Décodé dans une page vierge (la CSP de l'app ne bloque pas l'image), ouverte après la capture. */
async function couleurs(contexte, png, zones, largeur) {
  const vierge = await contexte.newPage();
  try {
    return await vierge.evaluate(async ({ src, zones, largeur, pas, ecart, noir, blanc }) => {
      const lire = async (b64) => { const i = new Image(); i.src = b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`; await i.decode(); const k = document.createElement('canvas'); k.width = i.width; k.height = i.height;
        const g = k.getContext('2d'); g.drawImage(i, 0, 0); return { d: g.getImageData(0, 0, k.width, k.height).data, w: k.width, h: k.height }; };
      const a = await lire(src), e = a.w / largeur, rendu = [];
      for (const z of zones) {
        const n = await lire(z.noir), b = await lire(z.blanc), [x0, y0, x1, y1] = z.rect, p = Math.min(pas, Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 4))), vues = [];
        let pts = 0;
        for (let y = y0 + p / 2; y < y1; y += p) for (let x = x0 + p / 2; x < x1; x += p) {
          const o = (Math.min(a.h - 1, Math.floor(y * e)) * a.w + Math.min(a.w - 1, Math.floor(x * e))) * 4;
          if (n.w !== a.w || b.w !== a.w || [0, 1, 2].some((j) => n.d[o + j] > noir || b.d[o + j] < blanc)) continue;
          pts++;
          const c = [a.d[o], a.d[o + 1], a.d[o + 2]];
          if (vues.length < 256 && !vues.some((v) => v.every((m, j) => Math.abs(m - c[j]) <= ecart))) vues.push(c);
        }
        rendu.push([vues.length, pts]);
      }
      return rendu;
    }, { src: `data:image/png;base64,${png.toString('base64')}`, zones, largeur, pas: PAS, ecart: ECART, noir: NOIR, blanc: BLANC });
  } finally { await vierge.close(); }
}

const decrireCanvas = (taille, n, hors) => (hors ? ` · canvas ${taille} ${hors} : non jugé` : n > 1 ? ` · canvas ${taille} dessiné (${n}${n >= 256 ? '+' : ''} couleurs)`
  : n === 1 ? ` · ⚠ canvas ${taille} uniforme : rien n'y est dessiné` : ` · ⚠ canvas ${taille} couvert : rien de lui n'est visible sur la capture`);
const depuis = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`;

/** Une capture par largeur : { prises: [{ largeur, f, ligne, vides (canvas jugés non dessinés), surface (points des canvas dessinés) }], echec (la raison, ou null),
 * etapes (l'échec vient de --etapes) }. Une capture écrite dont les canvas n'ont pas pu être examinés est retirée : aucune image ne reste sans sa ligne.
 * Rien n'est écrit sur la sortie : `main` décide d'abord du repli. */
async function capturer(navigateur, url, o, sortie, etapes) {
  const prises = [];
  for (const largeur of o.largeurs) {
    const f = join(sortie, `${o.nom}-${largeur}.png`);
    let contexte = null, ecrite = false, dansEtapes = false;
    try {
      contexte = await navigateur.newContext({ viewport: { width: largeur, height: largeur < 600 ? 844 : o.hauteur } });
      const page = await contexte.newPage();
      const statut = (await page.goto(url, { waitUntil: 'load', timeout: 60_000 }))?.status?.() ?? 0;
      if (statut >= 400) { // une page d'erreur n'est la page demandée que si la recette la reçoit aussi, relue à l'instant (pas le statut du départ : l'app a pu tomber depuis)
        const ici = await fetch(url, { signal: AbortSignal.timeout(5000) }).then((x) => x.status, () => 0);
        if (ici < 400) throw new Error(`HTTP ${statut} dans ce navigateur, ${ici ? `${ici} depuis la recette au même moment : il ne reçoit pas la page de l'app` : 'et l\'app ne répond plus à la recette'}`);
      }
      if (o.attendre) {
        await page.waitForSelector(o.attendre, { state: 'visible', timeout: 60_000 }).catch(async (e) => {
          if (!(await page.$(o.attendre).catch(() => null))) throw e;
          throw new Error(`--attendre « ${o.attendre} » est dans la page mais n'y devient jamais visible (le body d'une carte plein écran ne l'est jamais) : `
            + 'attends un élément visible, ou --etapes avec page.waitForSelector(…, { state: \'attached\' })');
        });
      }
      if (etapes) { dansEtapes = true; await etapes(page, { largeur }); dansEtapes = false; }
      await page.waitForTimeout(o.pause);
      const png = await page.screenshot({ path: f });
      ecrite = true;
      const zones = await listerCanvas(page);
      await masques(page, zones);
      const juges = zones.filter((z) => !z.hors), n = juges.length ? await couleurs(contexte, png, juges, largeur) : [];
      const de = (z) => n[juges.indexOf(z)] ?? [0, 0];
      prises.push({ largeur, f, vides: n.filter(([c]) => c <= 1).length, surface: n.reduce((t, [c, pts]) => t + (c > 1 ? pts : 0), 0),
        ligne: `ecran : ${f}${zones.map((z) => decrireCanvas(z.taille, de(z)[0], z.hors)).join('')}` });
    } catch (e) {
      if (ecrite) rmSync(f, { force: true });
      return { prises, etapes: dansEtapes, echec: `${largeur} px en échec : ${dansEtapes ? `--etapes ${o.etapes} : ` : ''}${ligne1(e)}${ecrite ? ' — capture écrite puis retirée : ses canvas n\'ont pas pu être examinés' : ''}` };
    } finally { await contexte?.close().catch(() => {}); }
  }
  return { prises, echec: null };
}

/** Après une reprise : largeur par largeur, la capture de la reprise (`s`) ne remplace celle du Chrome joint (`r`, mise de côté sous `cote`) que si elle dessine
 * plus (à surface égale, rien ne dit qu'elle montre la même chose : celle du Chrome joint reste) ; sinon celle du Chrome joint reprend son nom, et sa ligne le
 * dit. Rend { lignes, echec, gardees (les largeurs gardées du Chrome joint), reprises (celles de la reprise) } : en échec seulement s'il manque une largeur. */
function fusionner(r, s, o, cdp, cote) {
  const lignes = [], gardees = [], reprises = [];
  let manque = false;
  for (const largeur of o.largeurs) {
    const c = r.prises.find((x) => x.largeur === largeur), n = s.prises.find((x) => x.largeur === largeur);
    if (n && (!c || n.surface > c.surface)) { if (c) rmSync(cote(largeur), { force: true }); lignes.push(n.ligne); reprises.push(largeur); }
    else if (c) {
      renameSync(cote(largeur), c.f); gardees.push(largeur); // remplace, sous le nom définitif, la capture que la reprise y a écrite
      lignes.push(`${c.ligne} · capture du ${cdp} gardée (${!n ? `la reprise : ${s.echec}` : `la reprise en Chromium sans tête ${n.surface < c.surface ? 'y dessine moins' : 'n\'y dessine pas plus'}`})`);
    }
    else manque = true;
  }
  const meme = r.etapes && s.etapes && r.echec === s.echec ? ` — même échec dans le ${cdp} et en Chromium sans tête : regarde d'abord le fichier --etapes (sélecteur, attente), le navigateur n'explique pas l'écart` : '';
  return { lignes, echec: manque ? `${s.echec ?? r.echec}${meme}` : null, gardees, reprises };
}

const ligneNavigateur = (l) => `ecran : ${l.cdp ? l.chemin : `Chromium sans tête de ${l.chemin}`}, WebGL ${l.renderer}${l.essais?.length ? ` (avant : ${l.essais.join(' ; ')})` : ''}`;

/** La recette : sert l'app, lance Chromium avec WebGL logiciel, capture à chaque largeur, arrête tout. Rend le code de sortie. */
export async function main(argv, { env = process.env, cwd = process.cwd(), out = console.log, chemins, ici = ICI } = {}) {
  let o;
  try { o = lireOptions(argv, existsSync(join(ici, 'ecran.json')) ? JSON.parse(readFileSync(join(ici, 'ecran.json'), 'utf8')) : {}); } catch (e) { out(`ecran : ${ligne1(e)}`); return 2; }
  let etapes = null; // lu avant de servir l'app : un fichier d'étapes illisible n'est la faute d'aucun navigateur
  if (o.etapes) {
    try { etapes = (await import(pathToFileURL(resolve(cwd, o.etapes)).href)).default; if (typeof etapes !== 'function') throw new Error('aucune fonction exportée par défaut (export default async (page, { largeur }) => { … })'); }
    catch (e) { out(`ecran : --etapes ${o.etapes} illisible : ${ligne1(e)}`); return 2; }
  }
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
    const r = await capturer(lance.navigateur, url, o, sortie, etapes);
    let lignes = r.prises.map((x) => x.ligne), echec = r.echec, entete = null;
    const vides = r.prises.reduce((t, x) => t + x.vides, 0);
    if (lance.cdp && (echec || vides)) { // un Chrome joint qui ne voit pas l'app, perd le lien ou ne dessine pas : une reprise en SwiftShader, comparée largeur par largeur
      const cdp = lance.chemin, joint = ligneNavigateur(lance), raison = echec ?? `${vides} canvas non dessiné${vides > 1 ? 's' : ''}`;
      await fermer(lance.navigateur);
      const repli = await lancerWebgl(tous, ARGS_WEBGL);
      if (repli.navigateur) {
        const cote = (l) => join(sortie, `${o.nom}-${l}.cdp.png`); // les captures du Chrome joint, de côté le temps de la reprise : jamais perdues si elle fait moins bien
        for (const x of r.prises) renameSync(x.f, cote(x.largeur));
        lance = repli;
        const f = fusionner(r, await capturer(lance.navigateur, url, o, sortie, etapes), o, cdp, cote), g = f.gardees;
        ({ lignes, echec } = f);
        // la ligne du navigateur dit d'où viennent les captures écrites : « écarté » seulement si rien du Chrome joint n'est gardé
        const sort = !g.length ? `écarté après sa capture (${raison})` : `repris après sa capture (${raison}), ${g.length > 1 ? 'ses captures gardées' : 'sa capture gardée'} à ${g.join(', ')} px`;
        if (g.length && !f.reprises.length) entete = `${joint} (repris en Chromium sans tête de ${repli.chemin} après sa capture (${raison}) : aucune capture de la reprise retenue)`;
        else lance = { ...repli, essais: [`${cdp} : ${sort}`, ...(repli.essais ?? [])] };
      }
      else { entete = joint; lance = null; lignes.push(`ecran : ${cdp} : capture non reprise (${raison}) : aucun Chromium sans tête avec WebGL pour la reprendre (${repli.essais.join(' ; ') || 'aucun paquet Playwright'})`); }
    }
    out(entete ?? ligneNavigateur(lance));
    lignes.forEach((l) => out(l));
    if (echec) { out(`ecran : ${echec}`); return 5; }
    out(`ecran : fini en ${depuis(t0)} ; regarde les images (outil Read)`);
    return 0;
  } finally {
    if (lance?.navigateur) await fermer(lance.navigateur);
    app?.arreter();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) process.exitCode = await main(process.argv.slice(2));
