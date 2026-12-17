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
    throw new Error(`--storage-state ${chemin} : JSON illisible (${ouJsonCasse(texte, e)}) ; ${ATTENDU}`);
  }
}

/**
 * Où le JSON casse, sans jamais recopier le texte du fichier : le message de JSON.parse cite l'extrait autour de l'erreur, qui peut être la valeur
 * d'un cookie (second avis de la revue L1212). Seuls la ligne et la colonne sortent, ou « texte vide » / « fin du texte inattendue ».
 */
function ouJsonCasse(texte, e) {
  if (!texte.trim()) return 'texte vide';
  const m = /position (\d+)/.exec(String(e?.message));
  const pos = m ? Number(m[1]) : /end of JSON input/.test(String(e?.message)) ? texte.length : undefined;
  if (pos === undefined) return 'caractère inattendu, extrait non recopié';
  if (pos >= texte.length) return 'fin du texte inattendue';
  const avant = texte.slice(0, pos).split('\n');
  return `ligne ${avant.length}, colonne ${avant.at(-1).length + 1}`;
}

const RAISONS_LECTURE = { ENOENT: 'fichier absent', EISDIR: 'c\'est un dossier, pas un fichier' };
const pourquoiIllisible = (e) => RAISONS_LECTURE[e.code] ?? `fichier illisible (${e.code ?? e.message})`;

const estUrl = (v) => { try { new URL(v); return true; } catch { return false; } };
const SAME_SITE = ['Strict', 'Lax', 'None'];

/**
 * Ce qu'il manque au cookie `k` pour que Playwright l'accepte au contexte (règles de son newContext, essayées) : name et value textes ; une url
 * valable, ou un domain ET un path (jamais les deux à la fois) ; expires -1 ou positif et sameSite Strict, Lax ou None quand ils sont donnés. '' s'il est bon.
 * Le message ne cite que le champ, jamais une valeur.
 */
function ecartCookie(k) {
  if (!k || typeof k !== 'object' || typeof k.name !== 'string' || typeof k.value !== 'string') return 'n\'a pas de name et value textes';
  return ecartAdresse(k) || ecartAttributs(k);
}

/** Une url valable, ou un domain et un path non vides, jamais les deux à la fois. */
function ecartAdresse(k) {
  if (k.url === undefined) return typeof k.domain === 'string' && typeof k.path === 'string' && k.domain && k.path ? '' : 'n\'a pas de domain et path textes (ou une url)';
  if (k.domain !== undefined || k.path !== undefined) return 'a une url et un domain ou un path : l\'un ou l\'autre';
  return typeof k.url === 'string' && estUrl(k.url) ? '' : 'a une url qui n\'en est pas une';
}

const expiresValide = (v) => v === undefined || v === -1 || (Number.isFinite(v) && v > 0);

/** expires -1 ou positif, sameSite Strict, Lax ou None, quand ils sont donnés. */
function ecartAttributs(k) {
  if (!expiresValide(k.expires)) return 'a un expires autre que -1 ou un nombre de secondes positif';
  return k.sameSite === undefined || SAME_SITE.includes(k.sameSite) ? '' : 'a un sameSite autre que Strict, Lax ou None';
}

const origineValide = (k) => !!k && typeof k.origin === 'string' && estUrl(k.origin) && Array.isArray(k.localStorage);

/** Ce qui manque pour que `etat` soit un état Playwright (`cookies`, `origins` facultatif), ou '' quand il en est un. */
function ecartDeForme(etat) {
  if (!etat || typeof etat !== 'object' || Array.isArray(etat)) return `le fichier contient ${decrire(etat)}`;
  if (!Array.isArray(etat.cookies)) return `« cookies » est ${etat.cookies === undefined ? 'absent' : decrire(etat.cookies)}`;
  if (etat.origins !== undefined && !Array.isArray(etat.origins)) return `« origins » est ${decrire(etat.origins)}`;
  for (const [i, k] of etat.cookies.entries()) {
    const ecart = ecartCookie(k);
    if (ecart) return `cookies[${i}] ${ecart}`;
  }
  const g = (etat.origins ?? []).findIndex((k) => !origineValide(k));
  return g >= 0 ? `origins[${g}] n'a pas d'origin (une adresse) avec un tableau localStorage` : '';
}

/** La ligne d'en-tête de la session chargée : le fichier et ses comptes, sans aucune valeur. Rien sans --storage-state. */
export function libelleSession(session) {
  if (!session) return '';
  const expires = session.expires ? ` dont ${session.expires} expiré(s), ignoré(s) par le navigateur` : '';
  return `session chargée depuis ${session.fichier} (--storage-state) : ${session.cookies} cookie(s)${expires}, ${session.origines} origine(s) avec localStorage`;
}
