// Les options de `cadence sondes` (L778) : seuils par défaut, ligne de commande, et barres de défilement classiques (L1066). Playwright lance
// Chromium sans tête avec `--hide-scrollbars` : les barres n'y prennent aucune largeur, et les défauts de mise en page qu'elles causent (liste
// écrasée, barre décalée de la largeur de la barre) ne s'y voient jamais. `--barres` retire ce drapeau ; le rapport dit avec quelles barres la
// passe a été jouée.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

/** Les seuils par défaut, documentés dans docs/sondes-interaction.md#thresholds. */
export const DEFAUTS = Object.freeze({ seuil: 1, max: 30, parListe: 3, attente: 1000, charge: 5000, repos: 3000, largeur: 1440, hauteur: 900 });

const USAGE = 'usage : cadence sondes <url> [--largeur 1440] [--hauteur 900] [--seuil 1] [--max 30] [--par-liste 3] [--attente 1000] [--charge 5000] '
  + '[--repos 3000] [--attendus docs/qa/expectations.md] [--route /chemin] [--sans-balayage] [--barres] [--storage-state etat.json] [--json fichier] [--captures dossier]';

const NOMBRES = { largeur: 'largeur', hauteur: 'hauteur', seuil: 'seuil', max: 'max', 'par-liste': 'parListe', attente: 'attente', charge: 'charge', repos: 'repos' };

/** La ligne de commande en options ; lève une Error lisible. */
export function lireOptions(argv) {
  const opts = Object.fromEntries(Object.keys(NOMBRES).map((k) => [k, { type: 'string' }]));
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { ...opts, attendus: { type: 'string' }, route: { type: 'string' },
    json: { type: 'string' }, captures: { type: 'string' }, 'sans-balayage': { type: 'boolean' }, barres: { type: 'boolean' }, 'storage-state': { type: 'string' } } });
  if (positionals.length !== 1 || !/^(https?|file):/.test(positionals[0])) throw new Error(USAGE);
  const { attendus, route, json, captures, barres = false } = values;
  const o = { ...DEFAUTS, url: positionals[0], attendus, route, json, captures, sansBalayage: !!values['sans-balayage'], barres };
  if (values['storage-state'] !== undefined) {
    if (!values['storage-state'].trim()) throw new Error('--storage-state : chemin du fichier d\'état attendu (celui de storageState({ path }) de Playwright)');
    o.storageState = values['storage-state'];
  }
  for (const [cle, champ] of Object.entries(NOMBRES)) {
    if (values[cle] === undefined) continue;
    const n = Number(values[cle]);
    if (!Number.isFinite(n) || n < 0) throw new Error(`--${cle} : nombre positif attendu, reçu « ${values[cle]} »`);
    o[champ] = n;
  }
  return o;
}

/** Les options de lancement de Chromium : `ignoreDefaultArgs: ['--hide-scrollbars']` avec barres, rien sinon. */
export const optionsBarres = (barres) => (barres ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {});

/** Le libellé de l'en-tête du rapport : barres classiques, ou masquées (le lancement par défaut de Playwright). */
export const libelleBarres = (barres) => (barres ? 'barres de défilement classiques' : 'barres de défilement masquées (sans --barres)');

const ATTENDU = 'attendu : le fichier JSON écrit par storageState({ path }) de Playwright après la connexion, { "cookies": [...], "origins": [...] }';
const decrire = (v) => (Array.isArray(v) ? 'un tableau' : v === null ? 'null' : typeof v);

/**
 * Issue #85 (L1212) : l'état de session de `--storage-state`, lu UNE fois, avant le lancement du navigateur ; c'est cet objet, pas le chemin, qui
 * va au contexte (un fichier changé ou retiré pendant la passe ne change rien à ce qui a été chargé). Lève une Error qui nomme le fichier et la
 * raison (absent, dossier, illisible, JSON illisible, pas un état Playwright) : `cadence sondes` la rend avec le code 2. `resume` ne porte que des
 * comptes, jamais la valeur d'un cookie ni du localStorage : il entre dans le rapport et dans --json.
 */
export function lireEtatSession(chemin, lu = chemin, maintenant = Date.now()) {
  const etat = jsonDe(chemin, lu);
  const ecart = ecartDeForme(etat);
  if (ecart) throw new Error(`--storage-state ${chemin} : pas un état de session Playwright, ${ecart} ; ${ATTENDU}`);
  const origins = etat.origins ?? [];
  const expires = etat.cookies.filter((k) => typeof k.expires === 'number' && k.expires > 0 && k.expires * 1000 <= maintenant).length;
  return { etat: { cookies: etat.cookies, origins }, resume: { fichier: chemin, cookies: etat.cookies.length, expires, origines: origins.length } };
}

/** Le contenu JSON du fichier ; lève l'erreur qui dit pourquoi il n'a pas pu être lu (absent, dossier, droits) ou analysé. */
function jsonDe(chemin, lu) {
  let texte;
  try {
    texte = readFileSync(lu, 'utf8');
  } catch (e) {
    throw new Error(`--storage-state ${chemin} : ${pourquoiIllisible(e)} ; ${ATTENDU}`);
  }
  try {
    return JSON.parse(texte);
  } catch (e) {
    throw new Error(`--storage-state ${chemin} : JSON illisible (${String(e.message).split('\n')[0]}) ; ${ATTENDU}`);
  }
}

const RAISONS_LECTURE = { ENOENT: 'fichier absent', EISDIR: 'c\'est un dossier, pas un fichier' };
const pourquoiIllisible = (e) => RAISONS_LECTURE[e.code] ?? `fichier illisible (${e.code ?? e.message})`;

const cookieValide = (k) => !!k && typeof k.name === 'string' && typeof k.value === 'string' && (typeof k.domain === 'string' || typeof k.url === 'string');
const origineValide = (k) => !!k && typeof k.origin === 'string' && Array.isArray(k.localStorage);

/** Ce qui manque pour que `etat` soit un état Playwright (`cookies`, `origins` facultatif), ou '' quand il en est un. */
function ecartDeForme(etat) {
  if (!etat || typeof etat !== 'object' || Array.isArray(etat)) return `le fichier contient ${decrire(etat)}`;
  if (!Array.isArray(etat.cookies)) return `« cookies » est ${etat.cookies === undefined ? 'absent' : decrire(etat.cookies)}`;
  if (etat.origins !== undefined && !Array.isArray(etat.origins)) return `« origins » est ${decrire(etat.origins)}`;
  const c = etat.cookies.findIndex((k) => !cookieValide(k));
  if (c >= 0) return `cookies[${c}] n'a pas de name et value textes avec un domain (ou une url)`;
  const g = (etat.origins ?? []).findIndex((k) => !origineValide(k));
  return g >= 0 ? `origins[${g}] n'a pas d'origin texte avec un tableau localStorage` : '';
}

/** La ligne d'en-tête de la session chargée : le fichier et ses comptes, sans aucune valeur. Rien sans --storage-state. */
export function libelleSession(session) {
  if (!session) return '';
  const expires = session.expires ? ` dont ${session.expires} expiré(s), ignoré(s) par le navigateur` : '';
  return `session chargée depuis ${session.fichier} (--storage-state) : ${session.cookies} cookie(s)${expires}, ${session.origines} origine(s) avec localStorage`;
}
