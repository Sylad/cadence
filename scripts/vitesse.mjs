// Mesure de vitesse en vrai Chrome : `cadence vitesse` joue les pages déclarées dans un Chrome à écran joint par CDP, CPU ralenti
// 4× et réseau 4G, relève LCP, CLS et INP (interaction scriptée déclarée par page), les compare au budget de la page et à la mesure précédente
// gardée sous .cadence/vitesse/. Tout ce qui est propre à un projet (point CDP, adresse, pages, budgets) vient de la clé `vitesse:` de cadence.yaml :
// la recette est dans docs/vitesse.md. Ce fichier tient la clé, le calcul et le rendu ; la partie CDP est dans scripts/vitesse-cdp.mjs.
// JavaScript sans dépendance hors `yaml` (importé par main seulement), comme scripts/ecriture.mjs : src l'importe hors de son rootDir.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { lireEtapes } from './sondes-interaction.mjs';
import { joindreChrome, mesurerDansOnglet, Refus, sansBarre } from './vitesse-cdp.mjs';

/** Budgets par défaut : les seuils « bon » des Core Web Vitals (web.dev/articles/vitals) — LCP 2 500 ms, INP 200 ms, CLS 0,1. */
export const BUDGET = Object.freeze({ lcp: 2500, inp: 200, cls: 0.1 });
export const DEFAUTS = Object.freeze({ cpu: 4, reseau: '4g', tolerance: 10, repos: 3000, charge: 60000, budget: BUDGET });
/** En dessous de ces écarts, une hausse depuis la mesure précédente est du bruit, même au-delà de la tolérance en %. */
export const PLANCHERS = Object.freeze({ lcp: 100, inp: 20, cls: 0.01 });
export const METRIQUES = ['lcp', 'inp', 'cls'];
export const FICHIER_MESURES = '.cadence/vitesse/mesures.json';
const CLES = ['cdp', 'base', 'cpu', 'reseau', 'tolerance', 'repos', 'charge', 'budget', 'pages'];
const CLES_PAGE = ['route', 'budget', 'interaction'];
const RESEAUX = ['4g', 'aucun'];

// ── la clé vitesse: de cadence.yaml ─────────────────────────────────────────────────────────────────────────────────────────────

const positif = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const url = (v) => typeof v === 'string' && /^https?:\/\/\S+$/.test(v.trim());

function lireBudget(v, ou, ko) {
  if (v == null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) ko(`${ou} : objet { lcp, inp, cls } attendu`);
  const inconnue = Object.keys(v).find((k) => !METRIQUES.includes(k));
  if (inconnue) ko(`${ou}.${inconnue} inconnu (attendu : ${METRIQUES.join(', ')})`);
  const faux = METRIQUES.find((k) => v[k] != null && !positif(v[k]));
  if (faux) ko(`${ou}.${faux} : nombre positif attendu (${faux === 'cls' ? 'sans unité' : 'millisecondes'})`);
  return Object.fromEntries(METRIQUES.filter((k) => v[k] != null).map((k) => [k, v[k]]));
}

function lirePage(p, i, ko) {
  const ou = `.pages[${i}]`;
  if (typeof p === 'string') p = { route: p };
  if (!p || typeof p !== 'object' || Array.isArray(p)) ko(`${ou} : une route ou un objet { route, budget, interaction } attendu`);
  const inconnue = Object.keys(p).find((k) => !CLES_PAGE.includes(k));
  if (inconnue) ko(`${ou}.${inconnue} inconnu (attendu : ${CLES_PAGE.join(', ')})`);
  if (typeof p.route !== 'string' || !(p.route.startsWith('/') || url(p.route))) ko(`${ou}.route : un chemin qui commence par / ou une adresse http(s) attendu`);
  if (p.interaction != null && typeof p.interaction !== 'string') ko(`${ou}.interaction : une chaîne « <étape> ; <étape> » attendue`);
  let etapes = [];
  try { etapes = p.interaction ? lireEtapes(p.interaction, `${ou}.interaction`) : []; } catch (e) { ko(e.message); }
  return { route: p.route.trim(), budget: lireBudget(p.budget, `${ou}.budget`, ko), ...(p.interaction ? { interaction: p.interaction.trim(), etapes } : {}) };
}

function controlerScalaires(v, ko) {
  for (const k of ['cdp', 'base']) if (v[k] != null && !url(v[k])) ko(`.${k} : une adresse http(s) attendue (ex. http://127.0.0.1:9222)`);
  if (v.cpu != null && !(positif(v.cpu) && v.cpu >= 1)) ko('.cpu : facteur de ralentissement ≥ 1 attendu (4 : quatre fois plus lent)');
  if (v.reseau != null && !RESEAUX.includes(v.reseau)) ko(`.reseau : ${RESEAUX.join(' ou ')} attendu`);
  for (const k of ['tolerance', 'repos', 'charge']) if (v[k] != null && !positif(v[k])) ko(`.${k} : nombre positif attendu`);
  if (v.pages != null && !Array.isArray(v.pages)) ko('.pages : une liste de pages attendue');
}

/**
 * `valeur` : ce que le YAML donne sous `vitesse:`. Rend null sans la clé, sinon les réglages, défauts compris. Une forme mal formée lève une Error
 * qui commence par `fichier : vitesse` et nomme la clé fautive (la validation de cadence.yaml, src/config/config-set.ts, lit par ce même code).
 */
export function lireVitesse(valeur, fichier) {
  if (valeur == null) return null;
  const ko = (m) => { throw new Error(`${fichier} : vitesse${m}`); };
  if (typeof valeur !== 'object' || Array.isArray(valeur)) ko(` : objet { ${CLES.join(', ')} } attendu`);
  const inconnue = Object.keys(valeur).find((k) => !CLES.includes(k));
  if (inconnue) ko(`.${inconnue} inconnu (attendu : ${CLES.join(', ')})`);
  controlerScalaires(valeur, ko);
  const r = { ...DEFAUTS, budget: { ...BUDGET, ...lireBudget(valeur.budget, '.budget', ko) } };
  for (const k of ['cdp', 'base']) if (valeur[k] != null) r[k] = valeur[k].trim();
  for (const k of ['cpu', 'reseau', 'tolerance', 'repos', 'charge']) if (valeur[k] != null) r[k] = valeur[k];
  if (valeur.pages != null) r.pages = valeur.pages.map((p, i) => lirePage(p, i, ko));
  return r;
}

/** Les routes d'un fichier d'attendus QA : les titres `## /chemin` sans paramètre (`:id`), dans l'ordre ; `## *` et les autres titres sont sautés. */
export function routesDesAttendus(texte) {
  const routes = [];
  for (const l of texte.split('\n')) {
    const m = /^##\s+`?(\/[^\s`]*)/.exec(l);
    if (m && !m[1].includes(':') && !routes.includes(m[1])) routes.push(m[1]);
  }
  return routes;
}

// ── le calcul ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** LCP : la dernière entrée `largest-contentful-paint` relevée avant toute interaction, en ms ; null sans entrée. */
export const lcpDe = (entrees) => (entrees?.length ? entrees[entrees.length - 1] : null);

/**
 * CLS : la plus forte fenêtre de session (web.dev/articles/cls) — décalages sans saisie récente à moins d'1 s du précédent, fenêtre de 5 s au plus.
 * 0 sans décalage (une page qui ne bouge pas a un CLS de 0, pas « non mesuré »).
 */
export function clsDe(decalages = []) {
  let max = 0, somme = 0, debut = 0, dernier = -Infinity;
  for (const d of decalages.filter((x) => !x.entree).sort((a, b) => a.debut - b.debut)) {
    if (d.debut - dernier < 1000 && d.debut - debut < 5000) somme += d.valeur;
    else { somme = d.valeur; debut = d.debut; }
    dernier = d.debut;
    max = Math.max(max, somme);
  }
  return max;
}

/**
 * INP : la plus longue interaction (durée max des événements d'un même interactionId), et au-delà de 50 interactions le 98ᵉ centile
 * (une interaction écartée par tranche de 50, web.dev/articles/inp). null sans interaction relevée.
 */
export function inpDe(evenements = []) {
  const parId = new Map();
  for (const e of evenements) parId.set(e.id, Math.max(parId.get(e.id) ?? 0, e.duree));
  const durees = [...parId.values()].sort((a, b) => b - a);
  if (!durees.length) return null;
  return durees[Math.min(Math.floor(durees.length / 50), durees.length - 1)];
}

/** Les métriques d'un relevé brut de scripts/vitesse-cdp.mjs. INP absent (null) quand rien n'a été joué ou relevé. */
export function metriquesDe(releve) {
  if (releve.erreur) return { lcp: null, inp: null, cls: null };
  return { lcp: lcpDe(releve.lcp), inp: inpDe(releve.evenements), cls: clsDe(releve.decalages) };
}

/** Le budget d'une page : celui de la page, clé par clé, sinon le budget commun. */
export const budgetDe = (config, page) => ({ ...config.budget, ...(page.budget ?? {}) });

/**
 * Les écarts d'une page : `budget` quand une valeur dépasse son budget, `regression` quand elle a monté depuis la mesure précédente de plus de
 * `tolerance` % ET de plus que le plancher de la métrique. Jugé sur les valeurs brutes : l'arrondi d'affichage ne change pas un verdict.
 */
export function juger(valeurs, budget, precedente, tolerance) {
  const ecarts = [];
  for (const m of METRIQUES) {
    const v = valeurs[m];
    if (v == null) continue;
    if (budget[m] != null && v > budget[m]) ecarts.push({ type: 'budget', metrique: m, valeur: v, limite: budget[m] });
    const p = precedente?.[m];
    if (p != null && v > p * (1 + tolerance / 100) && v - p > PLANCHERS[m]) ecarts.push({ type: 'regression', metrique: m, valeur: v, avant: p });
  }
  return ecarts;
}

/** Ce qui n'a pas été mesuré sur une page : la page entière (erreur), le LCP, ou l'INP d'une interaction déclarée qui n'a rien relevé. */
export function nonMesures(page, releve, valeurs) {
  if (releve.erreur) return [releve.erreur];
  const r = [...(releve.manques ?? [])];
  if (valeurs.lcp == null) r.push('LCP : aucune entrée largest-contentful-paint');
  if (page.etapes?.length && valeurs.inp == null) r.push("INP : l'interaction déclarée n'a produit aucun événement mesuré");
  return r;
}

// ── la mesure précédente ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Les conditions d'une mesure : deux mesures ne se comparent que sous les mêmes. */
export const conditionsDe = (config) => ({ cpu: config.cpu, reseau: config.reseau });
const memes = (a, b) => !!a && !!b && a.cpu === b.cpu && a.reseau === b.reseau;

export function lirePrecedente(racine) {
  const f = join(racine, FICHIER_MESURES);
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
}

/** Les valeurs précédentes d'une route, sous les mêmes conditions seulement. */
export const precedenteDe = (precedente, conditions, route) => (memes(precedente?.conditions, conditions) ? precedente.pages?.[route] ?? null : null);

/** La mesure à garder : les valeurs neuves, et pour une métrique non mesurée cette fois la valeur précédente (sous les mêmes conditions). */
export function aGarder(precedente, conditions, resultats, date) {
  const pages = memes(precedente?.conditions, conditions) ? { ...precedente.pages } : {};
  for (const r of resultats) {
    if (METRIQUES.every((m) => r.valeurs[m] == null)) continue; // rien de mesuré : la mesure précédente reste telle quelle
    const avant = pages[r.route] ?? {};
    pages[r.route] = { ...Object.fromEntries(METRIQUES.map((m) => [m, r.valeurs[m] ?? avant[m] ?? null])), date };
  }
  return { version: 1, date, conditions, pages };
}

// ── le rendu ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const NOMS = { lcp: 'LCP', inp: 'INP', cls: 'CLS' };
/** Une valeur avec son unité : ms entières pour LCP et INP, trois décimales pour le CLS (sans unité). */
export const valeurLue = (m, v) => (v == null ? '—' : m === 'cls' ? v.toFixed(3).replace('.', ',') : `${Math.round(v)} ms`);

/** Une valeur écrite assez finement pour se distinguer de `autre` : un écart ne s'affiche jamais « 0,100 au-dessus de 0,100 ». */
export function valeurDistincte(m, v, autre) {
  if (valeurLue(m, v) !== valeurLue(m, autre)) return valeurLue(m, v);
  return m === 'cls' ? v.toFixed(5).replace('.', ',') : `${v.toFixed(1).replace('.', ',')} ms`;
}

function ligneEcart(e) {
  const nom = NOMS[e.metrique];
  const ref = e.type === 'budget' ? e.limite : e.avant;
  const v = valeurDistincte(e.metrique, e.valeur, ref);
  if (e.type === 'budget') return `  ✗ ${nom} ${v} au-dessus du budget (${valeurLue(e.metrique, ref)})`;
  return `  ✗ ${nom} ${v} : régression depuis la mesure précédente (${valeurLue(e.metrique, ref)})`;
}

function ligneMetrique(r, m) {
  if (m === 'inp' && r.valeurs.inp == null && !r.interaction) return 'INP — (aucune interaction déclarée)';
  return `${NOMS[m]} ${valeurLue(m, r.valeurs[m])} (budget ${valeurLue(m, r.budget[m])})`;
}

/** Le compte rendu lisible : en-tête (Chrome, conditions), une ligne par page, ses écarts et non-mesures, puis le bilan. */
export function formater(rapport) {
  const c = rapport.conditions;
  const lignes = [`vitesse : ${rapport.navigateur} par CDP (${rapport.cdp}), CPU ralenti ${c.cpu}×, réseau ${c.reseau === '4g' ? '4G lent (latence 562 ms, 1,4 Mbit/s)' : 'non ralenti'}`];
  for (const r of rapport.pages) {
    lignes.push(`${r.route}  ${METRIQUES.map((m) => ligneMetrique(r, m)).join(' · ')}`);
    for (const e of r.ecarts) lignes.push(ligneEcart(e));
    for (const n of r.nonMesures) lignes.push(`  ? non mesuré : ${n}`);
  }
  const b = rapport.bilan;
  lignes.push(`bilan : ${rapport.pages.length} page(s), ${b.budget} au-dessus du budget, ${b.regressions} en régression, ${b.nonMesurees} non mesurée(s) entièrement ou en partie${rapport.garde ? ` ; mesure gardée dans ${FICHIER_MESURES}` : ''}`);
  return lignes.join('\n');
}

/** 0 tout dans le budget sans régression, 1 un dépassement ou une régression, 3 sans écart mais une mesure manquante (passe partielle). */
export function codeSortie(rapport) {
  if (rapport.bilan.budget || rapport.bilan.regressions) return 1;
  return rapport.bilan.nonMesurees ? 3 : 0;
}

// ── la commande ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const AIDE = 'usage : cadence vitesse [--cdp http://hôte:9222] [--route /chemin] [--json] [--sans-garder]';

/**
 * Les pages déclarées sous vitesse.pages, sinon les routes du fichier d'attendus QA : `qa.expectations` lu par `lireQa` (readQaSettings de
 * src/config/qa-keys.ts : rogné, vide vaut absent, hors du dépôt refusé), docs/qa/expectations.md par défaut.
 */
function pagesDe(config, doc, cwd, lireQa) {
  if (config.pages) return config.pages;
  const attendus = join(cwd, lireQa(doc?.qa, join(cwd, 'cadence.yaml'), cwd).qaExpectations ?? 'docs/qa/expectations.md');
  return existsSync(attendus) ? routesDesAttendus(readFileSync(attendus, 'utf8')).map((route) => ({ route, budget: {} })) : [];
}

/**
 * La configuration de la commande : la clé vitesse: de cadence.yaml, --cdp par-dessus ; les pages déclarées, sinon celles du fichier d'attendus QA.
 * `lireQa` : la lecture de la clé qa: (readQaSettings de src/config/qa-keys.ts, compilé dans dist/config/qa-keys.js).
 */
export async function preparer(argv, cwd, lireQa) {
  const { values } = parseArgs({ args: argv, options: { cdp: { type: 'string' }, route: { type: 'string' }, json: { type: 'boolean' }, 'sans-garder': { type: 'boolean' } } });
  const { parse } = await import('yaml');
  const y = join(cwd, 'cadence.yaml');
  const doc = existsSync(y) ? parse(readFileSync(y, 'utf8')) : null;
  const config = lireVitesse(doc?.vitesse, 'cadence.yaml');
  if (!config) throw new Refus('aucune clé vitesse: dans cadence.yaml : déclarez au moins vitesse.cdp et vitesse.base (docs/vitesse.md)');
  if (values.cdp != null && !url(values.cdp)) throw new Refus(`--cdp : une adresse http(s) attendue, reçu « ${values.cdp} »`);
  const cdp = values.cdp ?? config.cdp;
  if (!cdp) throw new Refus('aucun point CDP : vitesse.cdp de cadence.yaml ou --cdp (ex. http://127.0.0.1:9222)');
  const pages = pagesDe(config, doc, cwd, lireQa).filter((p) => !values.route || p.route === values.route);
  if (!pages.length) throw new Refus(values.route ? `--route ${values.route} : page non déclarée` : 'aucune page : vitesse.pages de cadence.yaml, ou des sections ## /route dans le fichier d\'attendus QA');
  if (pages.some((p) => p.route.startsWith('/')) && !config.base) throw new Refus('vitesse.base manque : l\'adresse de l\'app à laquelle les routes sont jointes (ex. http://localhost:5173)');
  return { config: { ...config, cdp }, pages, json: !!values.json, garder: !values['sans-garder'] };
}

const adresse = (base, route) => (route.startsWith('/') ? `${sansBarre(base)}${route}` : route);

/** Mesure chaque page et la juge ; `mesurer(url, options)` est le transport (vrai CDP, ou faux dans les tests). */
export async function mesurerTout(p, precedente, mesurer) {
  const conditions = conditionsDe(p.config);
  const pages = [];
  for (const page of p.pages) {
    const url = adresse(p.config.base ?? '', page.route);
    const releve = await mesurer(url, { ...conditions, repos: p.config.repos, charge: p.config.charge, etapes: page.etapes ?? [] });
    const valeurs = metriquesDe(releve);
    const budget = budgetDe(p.config, page);
    const avant = precedenteDe(precedente, conditions, page.route);
    pages.push({ route: page.route, url, interaction: page.interaction ?? null, valeurs, budget, precedente: avant, ecarts: juger(valeurs, budget, avant, p.config.tolerance), nonMesures: nonMesures(page, releve, valeurs) });
  }
  const bilan = { budget: pages.filter((r) => r.ecarts.some((e) => e.type === 'budget')).length, regressions: pages.filter((r) => r.ecarts.some((e) => e.type === 'regression')).length, nonMesurees: pages.filter((r) => r.nonMesures.length).length };
  return { conditions, pages, bilan };
}

/**
 * `cadence vitesse` : 0 dans le budget, 1 dépassement ou régression, 3 passe partielle, 2 refus (clé absente ou fausse, aucun Chrome CDP joignable,
 * Chrome sans tête) ou mesure impossible (Chrome perdu pendant la mesure : rien n'est jugé ni gardé) — sans jamais lancer de navigateur.
 * `io.fetch` et `io.WebSocket` remplacent le transport (tests) ; `io.lireQa` la lecture de la clé qa: (à défaut, celle de dist/config/qa-keys.js) ;
 * `io.now` date la mesure.
 */
export async function main(argv, io) {
  const t = { fetch: io.fetch ?? globalThis.fetch, WebSocket: io.WebSocket ?? globalThis.WebSocket };
  let p, chrome;
  try {
    const lireQa = io.lireQa ?? (await import('../dist/config/qa-keys.js')).readQaSettings;
    p = await preparer(argv, io.cwd, lireQa);
    chrome = await joindreChrome(p.config.cdp, t);
  } catch (e) {
    io.err(e instanceof Refus ? `vitesse : ${e.message}` : `vitesse : ${e.message} (${AIDE})`);
    return 2;
  }
  const precedente = lirePrecedente(io.cwd);
  let mesure;
  try {
    mesure = await mesurerTout(p, precedente, (url, o) => mesurerDansOnglet(p.config.cdp, url, o, t));
  } catch (e) {
    // code 2, jamais 1 : en vérification de livraison, 1 se lit « dépassement de budget »
    io.err(`vitesse : mesure impossible : ${e instanceof Error ? e.message : String(e)} ; aucune page jugée, rien de gardé`);
    return 2;
  }
  const date = (io.now?.() ?? new Date()).toISOString();
  const rapport = { date, cdp: p.config.cdp, navigateur: chrome.navigateur, ...mesure, garde: p.garder };
  if (p.garder) {
    const f = resolve(io.cwd, FICHIER_MESURES);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify(aGarder(precedente, rapport.conditions, rapport.pages, date), null, 2) + '\n');
  }
  io.out(p.json ? JSON.stringify(rapport, null, 2) : formater(rapport));
  return codeSortie(rapport);
}
