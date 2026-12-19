// Sondes d'interaction : ce qu'une revue d'écrans au repos ne voit pas. Pour chaque case, bascule ou bouton d'une liste d'une
// page : le saut vertical de l'élément cliqué, la région qui a changé et sa distance, le défilement subi sans geste, le focus à l'ouverture d'un
// dialogue et Échap qui le ferme ; puis les parcours propres au projet, déclarés dans docs/qa/expectations.md (lignes `parcours:`).
// Générique : rien de propre à un projet. Lancé par `cadence sondes <url>` (bin/cadence.js) ; le ux-reviewer et le qa-reviewer le jouent.
// Playwright n'est pas une dépendance du paquet : il est pris sur la machine, dans l'ordre du qa-reviewer, et rien n'est jamais installé.
// La page reçoit le code de scripts/sondes-page.mjs. Méthode, seuils et format : docs/sondes-interaction.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { ARG_DEBOGAGE, armerGarde, couperLesEcritures, gardeDe, surveillerFenetres } from './sondes-garde.mjs';
import { lireEtatSession, lireOptions, optionsBarres } from './sondes-options.mjs';
import { classerOuverture, codeSortie, constatsClic, formater } from './sondes-rapport.mjs';
import { SCRIPT_SONDES } from './sondes-page.mjs';
import { constatsGeometrie, ecrireCapture, mesurerGeometrie } from './sondes-geometrie.mjs';

export { DEFAUTS, lireEtatSession, lireOptions } from './sondes-options.mjs';
export { classerOuverture, clicsMesures, codeSortie, constatsClic, formater, nonMesures, tousLesConstats } from './sondes-rapport.mjs';

const ETAPE = /^(cliquer|touche|attendre)\s+(.+?)(?:\s+[×x](\d+))?$/;

/**
 * Les parcours d'une route dans un fichier d'attendus : les lignes `parcours: <nom> → <étape> ; <étape> …` de sa section `## <route>`.
 * Étapes : `cliquer <sélecteur CSS> [×N]` (les N premiers éléments visibles, voisins dans l'ordre du document, cliqués un à un et mesurés),
 * `touche <touche>` (Escape, Tab…), `attendre <ms>`. Une étape inconnue lève une erreur qui cite la ligne.
 */
export function lireParcours(texte, route) {
  const out = [];
  let dedans = false;
  for (const brute of texte.split('\n')) {
    const titre = /^##\s+(.+?)\s*$/.exec(brute);
    if (titre) { dedans = titre[1].replace(/`/g, '') === route; continue; }
    const m = /^\s*(?:[-*]\s+)?parcours:\s*(.+?)\s*→\s*(.+)$/.exec(brute);
    if (!dedans || !m) continue;
    out.push({ nom: m[1], etapes: lireEtapes(m[2], `parcours « ${m[1]} »`) });
  }
  return out;
}

/**
 * Les étapes d'un parcours, `<étape> ; <étape> …` : `cliquer <sélecteur CSS> [×N]`, `touche <touche>`, `attendre <ms>`. Une étape inconnue lève une
 * erreur qui commence par `ou`. Lue aussi par `cadence vitesse` pour l'interaction déclarée d'une page.
 */
export function lireEtapes(texte, ou) {
  return texte.split(';').map((e) => e.trim().replace(/`/g, '')).filter(Boolean).map((e) => {
    const p = ETAPE.exec(e);
    if (!p) throw new Error(`${ou} : étape illisible « ${e} » (attendu : cliquer <sélecteur> [×N], touche <touche>, attendre <ms>)`);
    if (p[1] === 'cliquer') return { type: 'cliquer', sel: p[2], n: p[3] ? Number(p[3]) : 1 };
    if (p[1] === 'attendre') return { type: 'attendre', ms: Number(p[2]) || 0 };
    return { type: 'touche', touche: p[2] };
  });
}

/**
 * Où chercher Playwright, dans l'ordre : CADENCE_PLAYWRIGHT, le node_modules du dépôt, le serveur MCP Playwright en cours, le cache npx le plus récent.
 * Chaque chemin une fois (plusieurs processus du même serveur MCP le citaient chacun).
 */
export function cheminsPlaywright(env, cwd, processus, caches) {
  const out = [];
  if (env.CADENCE_PLAYWRIGHT) out.push(env.CADENCE_PLAYWRIGHT);
  out.push(join(cwd, 'node_modules', 'playwright'));
  for (const ligne of processus) {
    const m = /(\S+)\/node_modules\/\.bin\/playwright-mcp/.exec(ligne);
    if (m) out.push(join(m[1], 'node_modules', 'playwright'));
  }
  return [...new Set([...out, ...caches])];
}

function cachesNpx(home) {
  const dir = join(home, '.npm', '_npx');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((d) => join(dir, d, 'node_modules', 'playwright')).filter((p) => existsSync(p))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}

function processus() {
  try { return execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n'); } catch { return []; }
}

/** Le navigateur affiche-t-il des images ? Sans `requestAnimationFrame`, aucun clic n'aboutit (Playwright attend un élément stable) ni aucun saut ne se suit. */
async function afficheDesImages(navigateur) {
  const page = await navigateur.newPage();
  try {
    return await page.evaluate(() => new Promise((ok) => {
      let k = 0;
      const f = () => { k += 1; if (k >= 3) ok(true); else requestAnimationFrame(f); };
      requestAnimationFrame(f);
      setTimeout(() => ok(false), 2000);
    }));
  } finally {
    await page.close();
  }
}

/**
 * Les lancements essayés : rendu par le GPU d'abord, puis rendu logiciel (`--use-gl=disabled`) quand le GPU de la machine ne rend aucune image.
 * Chacun ouvre le port de débogage (127.0.0.1, port libre) par lequel la garde de lecture seule parle au navigateur (scripts/sondes-garde.mjs).
 */
const LANCEMENTS = [{ rendu: 'gpu', args: [ARG_DEBOGAGE] }, { rendu: 'logiciel', args: ['--use-gl=disabled', ARG_DEBOGAGE] }];

function chargerPlaywright(chemin) {
  try { return { chemin, pw: createRequire(join(resolve(chemin), 'package.json'))(resolve(chemin)) }; } catch { return null; }
}

/**
 * Les essais d'un rendu, dans l'ordre : le Chromium de chaque paquet, puis le Chrome installé UNE fois (c'est le même pour tous les paquets : chaque
 * essai qui ne rend aucune image coûte 2 s, et cinq paquets le relanceraient en vain avant d'atteindre un Chromium : 16 s de lancement).
 */
export const essaisDeLancement = (modules) => [
  ...modules.map((m) => ({ ...m, opts: {} })),
  ...modules.slice(0, 1).map((m) => ({ ...m, opts: { channel: 'chrome' } })),
];

/** Le navigateur lancé avec `opts` et `args`, gardé seulement s'il affiche des images ; null sinon. */
async function lancerQuiAffiche(pw, opts, args) {
  const navigateur = await pw.chromium.launch({ headless: true, ...opts, args }).catch(() => null);
  if (!navigateur) return null;
  if (await afficheDesImages(navigateur).catch(() => false)) return navigateur;
  await navigateur.close().catch(() => {});
  return null;
}

/**
 * Charge Playwright puis lance Chromium (celui d'un paquet, sinon Chrome installé : essaisDeLancement) ; null quand rien ne se lance. Un navigateur qui ne rend
 * aucune image
 * (GPU de la machine bloqué, sous WSL par exemple) est refermé et relancé en rendu logiciel ; `rendu` le dit, le rapport aussi (WebGL y est coupé).
 * Le navigateur prend ses dossiers temporaires (profil, artefacts) dans un dossier à lui, retiré par `fermer()` : une passe ne laisse rien dans le
 * dossier temporaire de la machine. La garde de lecture seule y est armée (armerGarde) ; si elle ne s'arme pas, `gardeErreur` le dit.
 */
export async function lancerNavigateur(env, cwd, { barres = false } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'cadence-sondes-'));
  const avant = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try {
    const modules = cheminsPlaywright(env, cwd, processus(), cachesNpx(env.HOME || '')).map(chargerPlaywright).filter(Boolean);
    for (const { rendu, args } of LANCEMENTS) {
      for (const { chemin, pw, opts } of essaisDeLancement(modules)) {
        const navigateur = await lancerQuiAffiche(pw, { ...opts, ...optionsBarres(barres) }, args);
        if (!navigateur) continue;
        // Sans garde, `sonder` refuse de jouer (lecture seule non garantie) : l'erreur est gardée pour le dire.
        const garde = await armerGarde(navigateur, tmp).catch((e) => ({ erreur: premiereLigne(e) }));
        const fermer = async () => { garde.fermer?.(); await navigateur.close(); rmSync(tmp, { recursive: true, force: true }); };
        return { navigateur, chemin, rendu, barres, gardeErreur: garde.erreur, fermer };
      }
    }
  } finally {
    if (avant === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = avant;
  }
  rmSync(tmp, { recursive: true, force: true });
  return null;
}

const premiereLigne = (e) => String(e?.message ?? e).split('\n')[0];

/**
 * Le clic et sa mesure, sans les écritures. Une navigation (document neuf, ou URL changée) rend { navigation: true, vers } : le contrôle « navigue »,
 * ce n'est ni un constat ni une erreur (revue r1 : un bouton qui fait `location.href = …` plantait la passe avec le code 1).
 */
async function clicMesure(s, id) {
  const { page, o } = s;
  const refus = await page.evaluate((i) => window.__sondes.sdAvant(i), id);
  if (refus) return { nonMesure: refus };
  const navs = s.navigations;
  try {
    await page.click(`[data-sonde-id="${id}"]`, { timeout: 2500 });
  } catch (e) {
    if (s.navigations !== navs) return { navigation: true, vers: page.url() };
    await page.evaluate(() => window.__sondeEtat?.obs.disconnect()).catch(() => {});
    return { nonMesure: `clic impossible : ${premiereLigne(e)}` };
  }
  let m;
  try {
    m = await page.evaluate((ms) => window.__sondes.sdApres(ms), o.attente);
  } catch (e) {
    // Le document a été remplacé pendant la mesure ; l'événement de navigation peut arriver après le rejet.
    if (s.navigations === navs && !/context was destroyed|navigat/i.test(premiereLigne(e))) throw e;
  }
  if (s.navigations !== navs || !m || m.etatPerdu) return { navigation: true, vers: await apresNavigation(s, navs) };
  if (m.dialogue) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    m.echap = await page.evaluate(() => window.__sondes.sdApresEchap());
  }
  return m;
}

/** L'URL où la page est allée : on attend (2 s au plus) que la navigation soit vue puis chargée. */
async function apresNavigation(s, navs) {
  for (let t = 0; s.navigations === navs && t < 2000; t += 50) await s.page.waitForTimeout(50);
  await s.page.waitForLoadState('load', { timeout: 10000 }).catch(() => {});
  return s.page.url();
}

/**
 * Un clic mesuré : avant, clic réel, suivi image par image, puis Échap si un dialogue s'est ouvert ; les écritures tentées pendant ce temps lui sont
 * rattachées. Une navigation partie juste après la mesure (bouton qui navigue en différé) fait encore de ce clic un clic qui navigue.
 */
async function mesurerClic(s, id, ou) {
  const debut = s.ecritures.length;
  const navs = s.navigations;
  let m = await clicMesure(s, id);
  await s.page.waitForTimeout(150); // une écriture ou une navigation partie à la fin de la mesure est rattachée ici, pas au clic suivant
  if (!m.navigation && s.navigations !== navs) m = { navigation: true, vers: await apresNavigation(s, navs) };
  const ecritures = s.ecritures.slice(debut);
  for (const e of ecritures) e.ou = ou;
  if (ecritures.length) m.ecritures = ecritures;
  return m;
}

/**
 * Ouvre la page dans un onglet neuf (l'ancien est fermé) : une navigation lancée par la page juste avant (bouton qui navigue en différé) ne peut
 * pas interrompre la réouverture. Les navigations du document principal sont comptées dans `s.navigations`.
 */
async function ouvrir(s) {
  const ancien = s.page;
  const page = await s.contexte.newPage();
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) s.navigations += 1; });
  s.page = page;
  if (ancien) await s.surveillance?.avantFermeture(ancien).catch(() => {}); // la sonde ne ferme pas une page dont elle lit encore le marqueur
  if (ancien) await ancien.close().catch(() => {});
  await s.page.goto(s.url, { waitUntil: 'load', timeout: 60000 });
  await s.page.waitForTimeout(s.o.charge);
  await noterOuverture(s);
}

/**
 * Issue #85 (L1212) : où la page s'est vraiment ouverte, relevé après le temps de chargement (une redirection du serveur comme celle d'un garde
 * de routes côté client), à chaque ouverture : la première et chaque réouverture, celles d'une session perdue en cours de passe (un clic qui
 * déconnecte) comprises. L'adresse est classée par classerOuverture : même page (requête ou ancre réécrites par la page), page de connexion, ou
 * ailleurs ; le champ de mot de passe visible n'est cherché que quand il peut changer la classe (une autre page, ou une requête nouvelle qui
 * nomme la connexion : L1217).
 */
async function noterOuverture(s) {
  s.ouvertures += 1;
  const vers = s.page.url();
  if (classerOuverture(s.url, vers, true) === 'meme') return;
  const motDePasse = await s.page.evaluate(() => [...document.querySelectorAll('input[type=password]')].some((e) => e.getClientRects().length > 0))
    .catch(() => false);
  const classe = classerOuverture(s.url, vers, motDePasse);
  if (classe === 'meme') return; // L1217 : `?login=success` sans champ de mot de passe
  const d = s.redirections.get(vers) ?? { vers, fois: 0, connexion: false };
  d.fois += 1;
  d.connexion ||= classe === 'connexion';
  s.redirections.set(vers, d);
}

/**
 * Un état que la lecture a laissé passer et que Playwright refuse au contexte : l'erreur nomme le fichier et la raison du navigateur, sur une ligne,
 * sans son journal d'appels (le message de Playwright ne cite que le champ fautif, jamais une valeur de cookie). Seule une erreur qui parle de l'état
 * (« storage state », « storageState. ») est attribuée au fichier : un navigateur fermé ou planté pendant newContext reste une passe interrompue.
 */
export function refusDuNavigateur(o, e) {
  const message = String(e?.message ?? e);
  if (!/storage state|storageState\./i.test(message)) return undefined;
  const raison = message.split('\nCall log:')[0].replace(/^browser\.newContext:\s*/, '').split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
  return new Error(`--storage-state ${o.session?.fichier ?? o.storageState} : refusé par le navigateur (${raison})`);
}

async function capturer(page, o, nom) {
  if (!o.captures) return undefined;
  mkdirSync(o.captures, { recursive: true });
  const chemin = join(o.captures, `${nom}.png`);
  await page.screenshot({ path: chemin });
  return chemin;
}

const ouControle = (c) => `« ${c.nom} » (${c.role}${c.liste ? ' de liste' : ''})`;

const etatDe = (s, id) => s.page.evaluate((i) => window.__sondes.sdEtatDe(i), id);
const auRetour = (k) => ({ ...k, texte: `au second clic (retour à l'état d'origine) : ${k.texte}` });

/** Un clic mesuré sur le contrôle `c`, ses constats et leur capture ; rend la mesure. */
async function cliquerControle(s, c) {
  const m = await mesurerClic(s, c.id, ouControle(c));
  c.mesure = m;
  c.constats = constatsClic(m, s.o.seuil);
  if (c.constats.length) c.capture = await capturer(s.page, s.o, `controle-${c.id}`);
  return m;
}

/** Le second clic, qui remet le contrôle dans son état d'origine, mesuré lui aussi ; rend vrai s'il a navigué. */
async function remettre(s, c) {
  c.retour = await mesurerClic(s, c.id, ouControle(c));
  c.constats.push(...constatsClic(c.retour, s.o.seuil).map(auRetour));
  return !!c.retour.navigation;
}

/** Rouvre la page dans un onglet neuf et marque à nouveau ses contrôles. */
async function rouvrirPage(s) {
  await ouvrir(s);
  await s.page.evaluate(([max, pl]) => window.__sondes.sdMarquer(max, pl), [s.o.max, s.o.parListe]);
}

/**
 * Un contrôle du balayage : clic mesuré ; s'il a changé d'état (un menu ouvert), les contrôles apparus (balayerReveles), puis le second clic
 * qui le remet dans son état, s'il n'y est pas revenu. Rend vrai quand la page doit être rouverte (navigation, ou page rouverte par un apparu).
 */
async function balayerUn(s, c, bilan) {
  const avant = await etatDe(s, c.id);
  const m = await cliquerControle(s, c);
  if (m.navigation) return true;
  if (!m.etatChange || m.dialogue) return false;
  const r = await balayerReveles(s, c, s.o.max - bilan.marques - bilan.reveles.length);
  bilan.reveles.push(...r.controles);
  bilan.couverts.push(...r.couverts);
  if (r.depasses) bilan.nonBalayes.push({ nom: c.nom, nombre: r.depasses });
  if (r.rouverte) return true; // page neuve, menu rouvert par la sonde : on repart d'une page fermée
  const apres = await etatDe(s, c.id);
  return apres?.etat !== avant?.etat && apres && avant ? remettre(s, c) : false;
}

/**
 * Le balayage : chaque contrôle marqué est cliqué, mesuré, puis remis dans son état (second clic mesuré lui aussi) ; une navigation est défaite
 * (page rouverte, contrôles marqués à nouveau). Une erreur de la sonde sur un contrôle le rend non mesuré et rouvre la page : la passe continue.
 * L1006 : quand le clic a changé l'état du contrôle (un menu ouvert), les contrôles qu'il a fait apparaître sont balayés avant le retour, dans la
 * même limite `--max` ; ceux que la limite laisse sont comptés (`nonBalayes`) et rendent la passe partielle.
 */
async function balayer(s) {
  const { controles, couverts } = await s.page.evaluate(([max, pl]) => window.__sondes.sdMarquer(max, pl), [s.o.max, s.o.parListe]);
  const bilan = { marques: controles.length, reveles: [], couverts, nonBalayes: [] };
  const tous = [];
  for (const c of controles) {
    const debut = bilan.reveles.length;
    let rouvrir;
    try {
      rouvrir = await balayerUn(s, c, bilan);
    } catch (e) {
      c.mesure = { nonMesure: `erreur de la sonde : ${premiereLigne(e)}` };
      c.constats ??= [];
      rouvrir = true;
    }
    tous.push(c, ...bilan.reveles.slice(debut));
    if (rouvrir) await rouvrirPage(s);
    await s.page.waitForTimeout(150);
  }
  return { controles: tous, couverts, nonBalayes: bilan.nonBalayes };
}

/** Un contrôle apparu : menu rouvert s'il a été refermé, clic mesuré, second clic s'il a changé d'état et reste visible ; rend vrai s'il a navigué. */
async function cliquerRevele(s, c, rouvrirMenu) {
  if (!(await etatDe(s, c.id))?.visible) await rouvrirMenu();
  const m = await cliquerControle(s, c);
  if (m.navigation) return true;
  const encore = m.etatChange && !m.dialogue ? await etatDe(s, c.id) : null;
  return encore?.visible ? remettre(s, c) : false;
}

/**
 * L1006 : les contrôles que le clic sur `ouvreur` a fait apparaître (le menu de l'en-tête à 390 px), chacun cliqué et mesuré, `place` au plus.
 * Un clic qui referme le menu le fait rouvrir (clic non mesuré sur l'ouvreur) avant le suivant ; un clic qui navigue rouvre la page, puis le menu.
 * Rend les contrôles mesurés, les couverts, le nombre laissé par la limite, et `rouverte` quand la page a été rouverte (l'ouvreur est alors fermé).
 */
async function balayerReveles(s, ouvreur, place) {
  const marquerReveles = () => s.page.evaluate(([p, max, pl]) => window.__sondes.sdMarquerReveles(p, max, pl), [ouvreur.id, Math.max(0, place), s.o.parListe]);
  // Rouvrir le menu : clic simple, non mesuré, sur son ouvreur, puis ses contrôles marqués à nouveau (mêmes ids, dans l'ordre du document).
  const rouvrirMenu = async () => {
    await s.page.click(`[data-sonde-id="${ouvreur.id}"]`, { timeout: 2500 }).catch(() => {});
    await s.page.waitForTimeout(s.o.attente);
    await marquerReveles();
  };
  const { controles, couverts, depasses } = await marquerReveles();
  let rouverte = false;
  for (const c of controles) {
    c.revelePar = ouvreur.nom;
    const navigue = await cliquerRevele(s, c, rouvrirMenu).catch((e) => {
      c.mesure = { nonMesure: `erreur de la sonde : ${premiereLigne(e)}` };
      c.constats ??= [];
      return false;
    });
    if (navigue) {
      rouverte = true;
      await rouvrirPage(s);
      await rouvrirMenu();
    }
    await s.page.waitForTimeout(150);
  }
  return { controles, couverts, depasses: depasses ?? 0, rouverte };
}

async function etape(s, e, k) {
  const { page, o } = s;
  if (e.type === 'attendre') { await page.waitForTimeout(e.ms); return []; }
  if (e.type === 'touche') {
    await page.keyboard.press(e.touche);
    await page.waitForTimeout(500);
    const echap = await page.evaluate(() => window.__sondes?.sdApresEchap() ?? null);
    return [{ etape: `touche ${e.touche}`, mesure: { echap }, constats: echap && !echap.ferme ? [{ type: 'echap', valeur: 0, texte: `${e.touche} ne ferme pas le dialogue ouvert (motif Dialog de l'ARIA APG)` }] : [] }];
  }
  const cibles = await page.evaluate(([sel, n, p]) => window.__sondes.sdMarquerSelecteur(sel, n, p), [e.sel, e.n, `p${k}`]);
  const out = [];
  if (cibles.length < e.n) out.push({ etape: `cliquer ${e.sel} ×${e.n}`, nonMesure: `${cibles.length} élément(s) visible(s) pour ${e.n} attendu(s)`, constats: [] });
  for (const c of cibles) {
    let m;
    try {
      m = await mesurerClic(s, c.id, `parcours, cliquer ${e.sel} « ${c.nom} »`);
    } catch (err) {
      m = { nonMesure: `erreur de la sonde : ${premiereLigne(err)}` };
    }
    const constats = constatsClic(m, o.seuil);
    out.push({ etape: `cliquer ${e.sel}`, nom: c.nom, mesure: m, constats, capture: constats.length ? await capturer(page, o, `parcours-${c.id}`) : undefined });
  }
  return out;
}

async function jouerParcours(s, parcours) {
  const out = [];
  for (const [k, p] of parcours.entries()) {
    await ouvrir(s);
    const pas = [];
    for (const [j, e] of p.etapes.entries()) pas.push(...await etape(s, e, `${k + 1}-${j + 1}`));
    out.push({ nom: p.nom, pas });
  }
  return out;
}

/**
 * Toute la passe sur une page, en lecture seule : la garde du navigateur (scripts/sondes-garde.mjs) doit être armée, sinon rien n'est sondé (lève).
 * Chaque écriture tentée est coupée, comptée et rattachée au clic qui l'a faite ; les Workers dédiés gardés, les cibles non gardées et les fonctions
 * retirées que la page a demandées (`coupees`, revue r3) sont rendus.
 */
export async function sonder(navigateur, url, o, parcours) {
  const garde = gardeDe(navigateur);
  if (!garde) throw new Error('garde de lecture seule absente (navigateur lancé sans port de débogage) : lecture seule non garantie, rien n\'est sondé');
  const ecritures = [];
  const coupees = [];
  const restes = [];
  const erreursCoupees = [];
  const fenetres = [];
  garde.ouvrirPasse(ecritures);
  // --storage-state (issue #85) : l'état déjà lu par main (lireEtatSession), jamais relu ici ; sans l'option, le contexte est celui d'avant.
  const session = o.etatSession ? { storageState: o.etatSession } : {};
  const contexte = await navigateur.newContext({ viewport: { width: o.largeur, height: o.hauteur }, serviceWorkers: 'block', ...session })
    .catch((e) => {
      garde.fermerPasse(); // la passe ouverte plus haut est rendue : une passe suivante sur ce navigateur reste possible
      throw (o.etatSession && refusDuNavigateur(o, e)) || e;
    });
  let bilanGarde;
  try {
    await couperLesEcritures(contexte, ecritures, { coupees, restes, erreurs: erreursCoupees, fenetres });
    await contexte.addInitScript({ content: SCRIPT_SONDES });
    const surveillance = surveillerFenetres(contexte, fenetres);
    const s = { contexte, page: null, url, o, ecritures, navigations: 0, surveillance, ouvertures: 0, redirections: new Map() };
    await ouvrir(s);
    const repos = await s.page.evaluate((ms) => window.__sondes.sdRepos(ms), o.repos);
    // L1252 : la géométrie au repos, avant tout clic (le balayage change la page) : chevauchements et contours (scripts/sondes-geometrie.mjs)
    const geometrie = await mesurerGeometrie(s.page, o.seuil);
    // pleine page (un constat sous la ligne de flottaison), nommée par la taille de vue et jamais écrasée par une autre passe du même dossier
    if (o.captures && constatsGeometrie(geometrie).length) {
      geometrie.capture = ecrireCapture(o.captures, `geometrie-${o.largeur}x${o.hauteur}`, await s.page.screenshot({ fullPage: true }));
    }
    const { controles, couverts, nonBalayes } = o.sansBalayage ? { controles: [], couverts: [], nonBalayes: [] } : await balayer(s);
    const parcoursMesures = await jouerParcours(s, parcours);
    await s.page.waitForTimeout(150); // une note de la garde partie à la fin est encore comptée
    for (const e of ecritures) e.ou ??= 'hors de tout clic (chargement, minuterie)';
    await surveillance.bilan();
    bilanGarde = garde.fermerPasse();
    return { url, largeur: o.largeur, hauteur: o.hauteur, seuil: o.seuil, date: new Date().toISOString(), rendu: o.rendu, repos, geometrie,
      controles, couverts, nonBalayes, parcours: parcoursMesures, ecrituresBloquees: ecritures.length, ecritures, workers: bilanGarde.workers,
      nonGardes: [...bilanGarde.echecs, ...restes], fenetres, coupees, erreursCoupees, ...(o.session ? { session: o.session } : {}),
      ouvertures: s.ouvertures, redirections: [...s.redirections.values()] };
  } finally {
    if (!bilanGarde) garde.fermerPasse();
    await contexte.close();
  }
}

/**
 * `cadence sondes` : 0 tout mesuré sans constat, 1 avec constats (et seulement alors), 3 sans constat mais des clics non mesurés (passe partielle),
 * 4 aucun clic mesuré (non mesurable), 2 usage, attendus illisibles, navigateur introuvable, garde de lecture seule non armée, cible (worker) non
 * gardée ou passe interrompue par une erreur (non vérifié).
 */
export async function main(argv, io) {
  let o;
  let parcours = [];
  try {
    o = lireOptions(argv);
    // Lu avant le navigateur : un fichier absent ou illisible est un refus d'usage (code 2), sans rien lancer.
    if (o.storageState) {
      const { etat, resume } = lireEtatSession(o.storageState, resolve(io.cwd, o.storageState));
      o.etatSession = etat;
      o.session = resume;
    }
    const fichier = o.attendus ?? (existsSync(join(io.cwd, 'docs/qa/expectations.md')) ? join(io.cwd, 'docs/qa/expectations.md') : undefined);
    if (fichier) parcours = lireParcours(readFileSync(resolve(io.cwd, fichier), 'utf8'), o.route ?? new URL(o.url).pathname);
  } catch (e) {
    io.err(`sondes : ${e.message}`);
    return 2;
  }
  const lance = await lancerNavigateur(io.env, io.cwd, { barres: o.barres });
  if (!lance) {
    io.err('sondes : aucun Playwright chargeable ni navigateur lançable (CADENCE_PLAYWRIGHT, node_modules, serveur MCP Playwright, cache npx) ; rien n\'est installé : non vérifié');
    return 2;
  }
  try {
    if (lance.gardeErreur) {
      io.err(`sondes : garde de lecture seule non armée (${lance.gardeErreur}) : rien n'est sondé, non vérifié`);
      return 2;
    }
    const r = { ...(await sonder(lance.navigateur, o.url, { ...o, rendu: lance.rendu }, parcours)), barres: lance.barres };
    if (o.json) writeFileSync(resolve(io.cwd, o.json), JSON.stringify(r, null, 2) + '\n');
    io.out(formater(r));
    return codeSortie(r);
  } catch (e) {
    // un état de --storage-state refusé par le navigateur est un refus d'usage : le fichier et la raison, pas une passe interrompue
    if (/^--storage-state /.test(e?.message ?? '')) { io.err(`sondes : ${e.message} : rien n'est sondé, non vérifié`); return 2; }
    io.err(`sondes : la passe s'est interrompue (${premiereLigne(e)}) : non vérifié`);
    return 2;
  } finally {
    await lance.fermer();
  }
}
