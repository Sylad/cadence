// L'environnement où une porte va jouer, lu AVANT de la jouer : sinon la porte rougit pour une raison qui n'est pas le
// code. Deux pièges : node_modules installé avant le dernier package-lock.json (assets reconstruits avec une ancienne
// dépendance, tests sautés), Node du PATH refusé par .nvmrc ou engines.node (la porte d'un cadence run hérite du PATH
// figé de la session du lead). Une seule lecture pour `cadence verify --gate` (src/verify/verify-gate.ts) et la porte
// d'un `cadence run` (v2/src/run/run.ts). JavaScript sans dépendance, comme arbre-non-commite.mjs ; sa déclaration est
// environnement-porte.d.mts.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marquer, verrouChange, verrouDeLInstallation, verrouRefuse } from './verrou-lot.mjs'; // L963 : verrou changé par le lot, npm ci avant la porte ; L1023 : verrou de la copie autre que celui de l'installation

/** La variable qui fait jouer la porte malgré un environnement périmé (un faux positif ne bloque jamais une porte). */
export const JOUER_QUAND_MEME = 'CADENCE_PORTE_ENV';

// Pas de profondeur bornée : chaque package-lock.json du dépôt est lu, à quelque niveau qu'il soit (une borne laisse passer un sous-projet profond).
// Les dépendances (node_modules), .git, les dossiers cachés et les sorties de construction ne sont pas parcourus.
const SAUTES = new Set(['node_modules', '.git', '.cadence-run', '.venv', 'dist']);
/** Écarts nommés par dossier ; au-delà, leur compte. */
const NOMMES = 5;

const lireJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

const saute = (nom) => SAUTES.has(nom) || nom.startsWith('.');

/**
 * Dans un dépôt git dont `racine` est la racine, les dossiers des package-lock.json que git suit ou ne
 * fait pas ignorer (un `tmp/copie/` ignoré n'est pas dans le périmètre de la porte : jamais lu, jamais de npm ci) ; null hors d'un dépôt git.
 */
function dossiersSuivis(racine) {
  const git = (...a) => spawnSync('git', a, { cwd: racine, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const top = git('rev-parse', '--show-toplevel');
  if (top.status !== 0) return null;
  let memeRacine = false;
  try {
    memeRacine = realpathSync(top.stdout.trim()) === realpathSync(racine);
  } catch {
    return null;
  }
  if (!memeRacine) return null;
  const r = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*package-lock.json');
  if (r.status !== 0) return null;
  const vus = new Set([racine]);
  for (const f of r.stdout.split('\0').filter(Boolean)) {
    const parties = f.split('/');
    if (basename(f) !== 'package-lock.json' || parties.slice(0, -1).some(saute)) continue;
    vus.add(join(racine, ...parties.slice(0, -1)));
  }
  return [...vus];
}

/** La racine et ses sous-dossiers, hors dépendances, dossiers cachés et dossiers de cadence ; dans un dépôt git, ceux de ses package-lock.json non ignorés. */
function dossiers(racine) {
  const suivis = dossiersSuivis(racine);
  if (suivis) return suivis;
  const vus = [racine];
  const descendre = (d) => {
    let entrees;
    try {
      entrees = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const x of entrees) {
      if (!x.isDirectory() || saute(x.name)) continue;
      vus.push(join(d, x.name));
      descendre(join(d, x.name));
    }
  };
  descendre(racine);
  return vus;
}

const nomDe = (cle) => cle.slice(cle.lastIndexOf('node_modules/') + 'node_modules/'.length);

/**
 * (a) Les paquets dont la version installée n'est pas celle de package-lock.json, et ceux que le lockfile demande sans qu'ils soient installés
 * (hors optionnels). Deux lectures réunies : node_modules/.package-lock.json (écrit par npm à chaque installation, tous les paquets), et le
 * package.json installé de chaque dépendance directe (node_modules/<nom>/package.json), qui ne dépend pas du lockfile caché : celui-ci peut dire
 * à jour un paquet installé à un autre majeur que le lockfile. [] quand node_modules est à jour ou qu'on ne
 * peut rien en dire (pas de node_modules, pas de lockfile v2+).
 */
export function ecartsLockfile(dossier) {
  const verrou = lireJson(join(dossier, 'package-lock.json'));
  if (!verrou?.packages) return [];
  if (!existsSync(join(dossier, 'node_modules'))) return ecartsResolus(dossier, verrou);
  const cache = lireJson(join(dossier, 'node_modules', '.package-lock.json'));
  const ecarts = new Map();
  if (cache?.packages) {
    for (const [cle, voulu] of Object.entries(verrou.packages)) {
      const e = ecart(cle, voulu, cache.packages[cle]);
      if (e) ecarts.set(cle, e);
    }
  }
  for (const nom of directes(verrou)) {
    const cle = `node_modules/${nom}`, voulu = verrou.packages[cle];
    if (!voulu || ecarts.has(cle)) continue;
    const e = ecart(cle, voulu, installeDirect(dossier, nom));
    if (e) ecarts.set(cle, e);
  }
  return [...ecarts.values()];
}

/**
 * Un dossier sans node_modules d'un monorepo aux dépendances remontées résout ses paquets dans un node_modules au-dessus, qui peut être en retard
 * sur son propre verrou (frontend résout yaml 2.8.2 à la racine, son verrou demande 2.9.0).
 * Chaque dépendance directe que Node résout est comparée au verrou. L1061 : dès qu'une dépendance directe est résolue (le dossier vit de l'installation
 * du dessus), une autre que rien ne résout est absente, comme dans un node_modules à lui ; quand aucune ne l'est, le dossier n'est pas jugé (un
 * sous-projet jamais installé).
 */
function ecartsResolus(dossier, verrou) {
  const lus = directes(verrou).map((nom) => ({ cle: `node_modules/${nom}`, voulu: verrou.packages[`node_modules/${nom}`], installe: installeDirect(dossier, nom) }))
    .filter((x) => x.voulu);
  if (!lus.some((x) => x.installe)) return [];
  return lus.flatMap((x) => {
    const e = ecart(x.cle, x.voulu, x.installe);
    return e ? [e] : [];
  });
}

/** Les dépendances directes déclarées à la racine du lockfile (dependencies, devDependencies, optionalDependencies). */
function directes(verrou) {
  const racine = verrou.packages[''] ?? {};
  return [...new Set(['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(racine[k] ?? {})))];
}

/**
 * Le paquet `nom` tel que Node le trouve depuis `dossier` : son package.json sous le node_modules le plus proche en remontant les dossiers (un node_modules
 * qui ne garde que des caches, comme v2/ de cadence, laisse Node le chercher au-dessus) ; undefined s'il n'est nulle part. Un package.json illisible
 * n'est pas jugé.
 */
function installeDirect(dossier, nom) {
  for (let d = resolve(dossier); ; d = dirname(d)) {
    const f = join(d, 'node_modules', nom, 'package.json');
    if (existsSync(f)) {
      const pj = lireJson(f);
      return pj ? { version: pj.version } : { version: undefined, illisible: true };
    }
    if (dirname(d) === d) return undefined;
  }
}

/** L'écart d'un paquet du lockfile (`voulu`) à ce qui est installé ; null s'il n'y en a pas, ou si le paquet n'est pas une dépendance installée par npm. */
function ecart(cle, voulu, installe) {
  if (!cle.includes('node_modules/') || voulu.link || voulu.inBundle) return null;
  if (!installe) return voulu.optional || voulu.devOptional ? null : `${nomDe(cle)} absent (${voulu.version ?? '?'} au lockfile)`;
  if (installe.illisible) return null;
  return voulu.version && installe.version !== voulu.version ? `${nomDe(cle)} ${installe.version ?? '?'} installé, ${voulu.version} au lockfile` : null;
}

// --- (b) versions de Node : .nvmrc, .node-version et engines.node (plages semver usuelles ; une syntaxe inconnue ne juge rien) ---

const PARTIELLE = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:[-+][0-9A-Za-z.+-]*)?$/;
/** Une version, éventuellement partielle (« 22 », « 22.12 », « 20.x ») : ses nombres jusqu'au premier joker ; null si ce n'en est pas une. */
function partielle(t) {
  const m = PARTIELLE.exec(t);
  if (!m) return null;
  const n = [];
  for (const p of m.slice(1, 4)) {
    if (p === undefined || /[xX*]/.test(p)) break;
    n.push(Number(p));
  }
  return n;
}
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const pleine = (n) => [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0];
/** La version qui suit une partielle au rang de son dernier nombre (22.12 → 22.13.0, 22 → 23.0.0). */
const suivante = (n) => (n.length === 1 ? [n[0] + 1, 0, 0] : [n[0], n[1] + 1, 0]);

/** Le haut exclu d'un « ^ » : la première version qui change le premier nombre non nul (^1.2 → 2.0.0, ^0.2.3 → 0.3.0, ^0.0.3 → 0.0.4). */
function hautCaret(n, bas) {
  if (bas[0] > 0 || n.length === 1) return [bas[0] + 1, 0, 0];
  return bas[1] > 0 || n.length === 2 ? [0, bas[1] + 1, 0] : [0, 0, bas[2] + 1];
}
const tilde = (n, bas) => [['>=', bas], ['<', n.length === 1 ? [bas[0] + 1, 0, 0] : [bas[0], bas[1] + 1, 0]]];
/** Par opérateur, les bornes d'une version partielle `n` non vide (`bas` : n complété de zéros). */
const OPERATEURS = {
  '>=': (n, bas) => [['>=', bas]],
  '<': (n, bas) => [['<', bas]],
  '>': (n, bas) => [n.length === 3 ? ['>', bas] : ['>=', suivante(n)]],
  '<=': (n, bas) => [n.length === 3 ? ['<=', bas] : ['<', suivante(n)]],
  '^': (n, bas) => [['>=', bas], ['<', hautCaret(n, bas)]],
  '~': tilde,
  '~>': tilde,
  '': (n, bas) => (n.length === 3 ? [['=', bas]] : [['>=', bas], ['<', suivante(n)]]),
};
OPERATEURS['='] = OPERATEURS[''];

/** Un comparateur (« >=22.12 », « ^20.19.0 », « ~1.2 », « 20.x ») en bornes [op, version pleine] ; null si illisible. */
function bornes(tok) {
  const m = /^(>=|<=|>|<|=|\^|~>?|)\s*(.*)$/.exec(tok);
  const op = m[1], n = partielle(m[2]);
  if (!n) return null;
  if (n.length === 0) return op === '<' || op === '>' ? [['<', [0, 0, 0]]] : [];
  return OPERATEURS[op](n, pleine(n));
}
const tient = (v, [op, b]) => ({ '>=': cmp(v, b) >= 0, '>': cmp(v, b) > 0, '<=': cmp(v, b) <= 0, '<': cmp(v, b) < 0, '=': cmp(v, b) === 0 })[op];

/** `version` (« v22.22.3 ») satisfait-elle `plage` (engines.node) ? null quand la plage n'est pas lisible : rien n'est jugé. */
export function satisfait(version, plage) {
  const v = partielle(version.trim());
  if (!v || v.length < 3) return null;
  const ensembles = String(plage).split('||').map((s) => s.trim());
  let lisible = true;
  for (const ens of ensembles) {
    // « 1.2.3 - 2.3.4 » : plage à trait d'union ; les opérateurs séparés de leur version (« >= 18 ») sont recollés.
    const toks = ens.replace(/(>=|<=|>|<|=|\^|~>?)\s+/g, '$1').split(/\s+/).filter(Boolean);
    const cmps = toks.length === 3 && toks[1] === '-' ? [`>=${toks[0]}`, `<=${toks[2]}`] : toks;
    const b = cmps.map(bornes);
    if (b.some((x) => x === null)) {
      lisible = false;
      continue;
    }
    if (b.flat().every((c) => tient(v, c))) return true;
  }
  return lisible ? false : null;
}

/**
 * La version de .nvmrc ou .node-version (« 22 », « v22.12.0 ») tenue par `version` ? null pour un alias (lts/*, node) : rien n'est jugé.
 * Jamais au patch près. Toujours le même majeur ; quand une engines.node est déclarée, c'est elle qui dit le minimum (warhammer40k :
 * .nvmrc 22.23.5, engines >=22.12.0, Node 22.22.3 accepté) ; sans engines, la version de .nvmrc est un minimum dans son majeur (22.23.6 la tient).
 */
function tientNvmrc(version, voulu, auMajeur) {
  const n = partielle(voulu.trim()), v = partielle(version.trim());
  if (!n || !n.length || !v || v.length < 3) return null;
  if (v[0] !== n[0]) return false;
  return auMajeur || cmp(v, pleine(n)) >= 0;
}

/** La version de `node` que trouve le PATH de `env` (celui des commandes de la porte), ou null s'il n'y en a pas. */
export function nodeDuPath(env = process.env) {
  const r = spawnSync('node', ['--version'], { env, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Un chemin collé tel quel dans bash (entre apostrophes dès qu'il a autre chose que lettres, chiffres, « _ . / - »). */
const shell = (t) => (/^[\w./-]+$/.test(t) ? t : `'${t.replaceAll("'", "'\\''")}'`);

const RELANCER = 'puis relancer la porte depuis un shell où « node --version » la donne (la porte d\'un cadence run hérite du PATH de la session qui l\'a lancé : relancer cette session)';

/**
 * Ce qui rendrait la porte jouée dans `racine` trompeuse, chaque problème avec la commande qui remet à niveau : { probleme, remede }[] ; [] si rien.
 * `env` : l'environnement des commandes de la porte (son PATH trouve le Node qu'elles lanceront). `node` : la version déjà lue (tests), sinon
 * `nodeDuPath(env)`.
 */
// `arbre` : le dossier qui fournit les dépendances de `racine` et que nomment les remises à niveau — l'arbre principal quand la porte
// joue dans une copie jetable, retirée à la fin de la porte (src/verify/verify-gate.ts) ; `racine` elle-même sinon. `reference` (L963) : la référence
// git du lot (cible du run, origin/main) ; un package-lock.json changé contre elle demande node_modules installé depuis lui (scripts/verrou-lot.mjs).
export function environnementPerime(racine, env = process.env, node, { arbre = racine, reference } = {}) {
  const dirs = dossiers(racine);
  return [...perimesLockfile(racine, dirs, arbre, reference), ...perimesNode(racine, dirs, env, node, arbre)];
}

const nomRelatif = (racine, d) => relative(racine, d) || '.';

const lireTexte = (f) => {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};

/** Le dossier de `arbre` qui correspond à `d` (un dossier de `racine`). */
const dansArbre = (racine, arbre, d) => (arbre === racine ? d : join(arbre, relative(racine, d)));

/**
 * La remise à niveau de node_modules de `d`. Dans une copie, ses node_modules viennent de l'arbre principal : `npm ci`
 * y remet la copie à niveau à la porte suivante seulement si son package-lock.json est celui de la copie ; sinon (arbre
 * principal à un autre commit, ou lockfile modifié) aucune commande ne le peut.
 */
function remiseLockfile(racine, arbre, d) {
  const cible = dansArbre(racine, arbre, d);
  if (cible === d || lireTexte(join(cible, 'package-lock.json')) === lireTexte(join(d, 'package-lock.json'))) return `cd ${shell(cible)} && npm ci`;
  return `aucune possible depuis l'arbre principal ${arbre} : son ${nomRelatif(racine, d)}/package-lock.json n'est pas celui du commit joué, dont la copie reprend les node_modules`
    + ` (HEAD à un autre commit, ou lockfile modifié) — ${JOUER_QUAND_MEME}=jouer joue la porte quand même ; sinon la rejouer une fois l'arbre principal au sha et « cd ${shell(cible)} && npm ci » fait`;
}

/** (a) Les dossiers dont node_modules est en retard sur package-lock.json, ou n'en vient pas alors que le lot l'a changé (`reference`, L963). */
function perimesLockfile(racine, dirs, arbre, reference) {
  const problemes = [];
  for (const d of dirs.filter((x) => existsSync(join(x, 'package-lock.json')))) {
    // Revue L963 : le verrou changé se lit aussi quand il y a des écarts (un lot qui monte une dépendance sans npm install) ; sinon un refus
    // de npm ci y passait pour un environnement périmé, rendu au lead
    const e = ecartsLockfile(d), nom = nomRelatif(racine, d), ref = verrouChange(racine, d, reference);
    if (ref && !e.length) problemes.push(perimeVerrou(racine, arbre, d, ref));
    else if (!e.length && verrouDeLInstallation(d, dansArbre(racine, arbre, d))) problemes.push(perimeCopie(racine, arbre, d));
    if (!e.length) continue;
    const dits = e.slice(0, NOMMES).join(' ; ') + (e.length > NOMMES ? ` ; et ${e.length - NOMMES} autre(s)` : '');
    const quoi = existsSync(join(d, 'node_modules')) ? `${nom}/node_modules n'est pas à jour de` : `${nom} n'a pas de node_modules et résout ses dépendances au-dessus, en retard sur`;
    const lot = ref ? { remede: remedeVerrou(racine, arbre, d), verrou: ref } : { remede: remiseLockfile(racine, arbre, d) };
    problemes.push({ probleme: `${quoi} ${nom}/package-lock.json (${e.length} écart(s) : ${dits})`, dossier: d, ecarts: e.length, ...lot });
  }
  return problemes;
}

/** L963 : le verrou de `d` changé par le lot contre `ref`, node_modules venu d'ailleurs ; npm ci en échec sur lui échouera aussi en CI. */
function perimeVerrou(racine, arbre, d, ref) {
  const nom = nomRelatif(racine, d);
  return { probleme: `${nom}/package-lock.json changé par le lot (contre ${ref}) : ${nom}/node_modules n'a pas été installé depuis ce verrou (la CI joue npm ci)`,
    remede: remedeVerrou(racine, arbre, d), dossier: d, ecarts: 0, verrou: ref };
}

/** L1023 : node_modules de `d` copié de l'arbre principal, où il a été installé depuis un autre verrou ; npm ci dans la copie l'en sort (la copie,
 * jetable ou retirée au refus, n'est pas un lieu de geste : en échec, le geste est celui de l'arbre principal). */
function perimeCopie(racine, arbre, d) {
  const nom = nomRelatif(racine, d);
  return { probleme: `${nom}/node_modules vient de l'arbre principal ${arbre}, installé depuis un autre ${nom}/package-lock.json que celui de la copie`,
    remede: remiseLockfile(racine, arbre, d), dossier: d, ecarts: 0, copie: true };
}

/** La remise à niveau d'un dossier au verrou changé par le lot : npm ci, et, s'il refuse le verrou, la correction du lot. */
const remedeVerrou = (racine, arbre, d) => `${remiseLockfile(racine, arbre, d)} ; s'il y échoue aussi, le verrou du lot n'est pas installable (la CI échouera`
  + ` pareil) : npm install dans ${nomRelatif(racine, d)}, puis commiter package.json et package-lock.json ensemble`;

/** Les versions de Node demandées : .nvmrc et .node-version de la racine, engines.node de la racine et des projets installés
 * (un package.json de fixture de test ne dit rien du Node de la porte). L1061 : une seule commande nvm pour toutes (choisirNvm), la même sous chaque
 * problème ; avant, .nvmrc disait sa version exacte et engines.node son majeur, deux gestes pour un seul Node. */
function exigencesNode(racine, dirs, arbre) {
  const engines = [];
  for (const d of dirs.filter((x) => x === racine || existsSync(join(x, 'package-lock.json')))) {
    const plage = lireJson(join(d, 'package.json'))?.engines?.node, nom = nomRelatif(racine, d);
    if (typeof plage !== 'string' || !plage.trim()) continue;
    const ou = `${nom === '.' ? '' : `${nom}/`}package.json (engines.node)`;
    engines.push({ ou, voulu: plage.trim(), juge: (v) => satisfait(v, plage), nvm: versionsNvm(plage.trim()) });
  }
  const nvmrc = [];
  for (const f of ['.nvmrc', '.node-version'].filter((x) => existsSync(join(racine, x)))) {
    const voulu = readFileSync(join(racine, f), 'utf8').split('\n')[0].trim(), n = partielle(voulu);
    const nvm = n?.length ? [{ v: voulu, bas: pleine(n), majeur: n.length === 1 }] : []; // un alias (lts/*) ne donne aucune version
    if (voulu) nvmrc.push({ ou: f, voulu, juge: (v) => tientNvmrc(v, voulu, engines.length > 0), nvm });
  }
  const toutes = [...nvmrc, ...engines], v = choisirNvm(toutes);
  const sansNvm = (t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'nvm'));
  return toutes.map((t) => ({ ...sansNvm(t), installer: v ? `cd ${shell(arbre)} && nvm install ${v} && nvm use ${v}` : sansVersion(t, toutes) }));
}

/**
 * La version à donner à nvm que tiennent toutes les exigences : celle de .nvmrc d'abord (nvm use la lit aussi), puis celle de chaque engines.node ; un
 * majeur seul (nvm prend le plus récent du majeur) quand le bas et le haut du majeur tiennent tout, sinon sa borne basse exacte. null si aucune ne tient tout.
 */
function choisirNvm(toutes) {
  const tientTout = (n) => toutes.every((x) => x.juge(`v${n.join('.')}`) !== false);
  for (const c of toutes.flatMap((x) => x.nvm)) {
    if (c.majeur && tientTout(c.bas) && tientTout([c.bas[0], 999, 999])) return c.v;
    if (tientTout(c.bas)) return c.majeur ? c.bas.join('.') : c.v;
  }
  return null;
}

/**
 * Sans version commune : la raison, jamais une commande inventée ni « <version> » (bash le lit comme une redirection). Une version candidate existe
 * (`.nvmrc`, ou la borne basse d'une engines.node, qui se tiennent elles-mêmes) et aucune ne tient tout : les exigences se contredisent, même quand
 * une seule donne une version (revue du 10-12 : .nvmrc 20 et engines.node « <18 » donnaient « nvm install 20 » sous les deux problèmes, et le second
 * restait après le geste). Sans aucune candidate (alias lts/*, plage sans borne basse), la plage elle-même.
 */
function sansVersion(x, toutes) {
  const juges = toutes.filter((t) => t.nvm.length || t.ou.endsWith('(engines.node)'));
  if (!toutes.some((t) => t.nvm.length)) return `installer et activer un Node dans « ${x.voulu} » (aucune borne basse lisible : choisir sa version dans « nvm ls-remote »)`;
  return `aucune version de Node ne tient à la fois ${juges.map((t) => `${t.ou} (${t.voulu})`).join(' et ')} : les accorder dans le dépôt`;
}

/**
 * Les versions à donner à nvm pour une engines.node, jamais « <version> » : une par ensemble de la plage (« a || b ») dont la borne basse est lisible,
 * le dernier (le plus récent d'ordinaire) d'abord. Chacune { v, bas, majeur } — son majeur seul quand aucune borne haute ne coupe ce majeur (nvm prend
 * le plus récent du majeur), sinon la borne basse exacte ; [] sans borne basse (« <18 »). Revue du 11-12 : seul le dernier ensemble était gardé ;
 * .nvmrc 22 et « ^20.19.0 || ^22.12.0 || ^24.0.0 » donnaient « les accorder dans le dépôt » alors que Node 22.12 tient les deux.
 */
function versionsNvm(plage) {
  const lues = [];
  for (const ens of String(plage).split('||').map((x) => x.trim()).reverse()) {
    const toks = ens.replace(/(>=|<=|>|<|=|\^|~>?)\s+/g, '$1').split(/\s+/).filter(Boolean);
    const b = (toks.length === 3 && toks[1] === '-' ? [`>=${toks[0]}`, `<=${toks[2]}`] : toks).map(bornes);
    if (!b.length || b.some((x) => x === null)) continue;
    const c = b.flat(), bas = c.filter(([op]) => op === '>=' || op === '>' || op === '=').map(([op, v]) => (op === '>' ? [v[0], v[1], v[2] + 1] : v)).sort(cmp).at(-1);
    if (!bas) continue;
    const majeur = [bas[0] + 1, 0, 0], coupe = c.some(([op, v]) => op === '=' || (op === '<' && cmp(v, majeur) < 0) || (op === '<=' && cmp(v, majeur) < 0));
    if (satisfait(`v${bas.join('.')}`, plage)) lues.push({ v: coupe ? bas.join('.') : String(bas[0]), bas, majeur: !coupe });
  }
  return lues;
}

/** (b) Le Node du PATH de la porte hors des versions demandées ; `node` : la version déjà lue (tests), sinon lue sur le PATH de `env`. */
function perimesNode(racine, dirs, env, node, arbre) {
  const exigences = exigencesNode(racine, dirs, arbre);
  if (!exigences.length) return [];
  const v = node === undefined ? nodeDuPath(env) : node;
  if (v === null) return [{ probleme: `aucun node sur le PATH de la porte, alors que ${exigences.map((x) => `${x.ou} demande ${x.voulu}`).join(', ')}`, remede: `${exigences[0].installer}, ${RELANCER}` }];
  return exigences.filter((x) => x.juge(v) === false).map((x) => ({ probleme: `le Node du PATH de la porte est ${v}, ${x.ou} demande ${x.voulu}`, remede: `${x.installer}, ${RELANCER}` }));
}

// --- La remise à niveau de node_modules jouée par la porte elle-même ---
// La remise à niveau est connue (npm ci du dossier) : la demander à l'humain bloque un run pour rien. La porte la joue donc elle-même, lockfile seul
// (un Node hors de .nvmrc ou engines.node reste rendu : la porte ne change pas le Node de la session), et ne rend la main que si npm ci échoue.

/** Délai d'un npm ci joué par la porte. */
const DELAI_NPM_CI_MS = 15 * 60_000;
/** Lignes de la fin de la sortie d'un npm ci en échec, gardées dans la cause. */
const FIN_SORTIE = 8;

/** Le garde d'un npm ci (scripts/npm-ci-garde.mjs) : il voit les signaux que ce processus, bloqué dans spawnSync, ne voit pas. */
const GARDE = fileURLToPath(new URL('./npm-ci-garde.mjs', import.meta.url));
/** Ce qu'on attend d'un garde encore vivant dans un dossier avant d'y toucher. */
const ATTENTE_GARDE_MS = 10_000;

/** La marque du garde qui joue npm ci dans `dossier` (son pid) : hors du dossier, pour ne laisser aucun fichier non suivi dans un worktree. */
export const marqueGarde = (dossier) => join(tmpdir(), `cadence-npm-ci-${createHash('sha256').update(cheminReel(dossier)).digest('hex').slice(0, 16)}`);
/** Le dossier sous son nom réel (un lien vers lui donne la même marque) ; absent, son chemin absolu. */
const cheminReel = (d) => { try { return realpathSync(d); } catch { return resolve(d); } };

/** Le garde noté par `marque` vit-il encore ? */
function gardeVivant(marque) {
  const pid = Number(texteDe(marque));
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); } catch (e) { if (e.code !== 'EPERM') return false; }
  const stat = texteDe(`/proc/${pid}/stat`); // un zombie (fini, pas encore relevé par son parent) répond encore à kill 0 : il n'écrit plus rien
  return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z';
}
const texteDe = (f) => { try { return readFileSync(f, 'utf8').trim(); } catch { return ''; } };

/**
 * Revue du 11-12 (L1061) : un npm ci dont le lanceur a été tué (kill du run seul) est arrêté par son garde, dans les 50 ms ; qui arrive entre-temps
 * (une reprise immédiate) attend la fin de ce garde avant de remettre un node_modules en place et de rejouer npm ci dans le même dossier — sinon
 * l'installation encore active était retirée sous npm. Borné : au-delà (pid repris par un autre processus), on continue ; la marque est retirée dans
 * tous les cas (un garde qui finit retire la sienne, un garde tué net la laisse).
 */
function attendreLesGardes(dirs, delaiMs = ATTENTE_GARDE_MS) {
  for (const m of dirs.map(marqueGarde)) {
    for (const fin = Date.now() + delaiMs; gardeVivant(m) && Date.now() < fin;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    rmSync(m, { force: true }); // la marque d'un garde tué net (kill -9), ou d'un pid repris : elle ne reste pas derrière lui
  }
}

/**
 * `npm ci` dans `dossier` avec l'environnement de la porte, sous son garde : { code, sortie } (code 127 quand npm n'a pas pu être
 * lancé, 124 au délai ; 126 quand node_modules n'a pas pu être mis de côté ; 130 et `interrompu` sur un signal).
 */
function npmCi(dossier, env) {
  const options = { cwd: dossier, env, encoding: 'utf8', timeout: DELAI_NPM_CI_MS, maxBuffer: 64 * 1024 * 1024 };
  const r = spawnSync(process.execPath, [GARDE, String(process.pid), marqueGarde(dossier)], options);
  const signal = signalRecu(r);
  if (signal) return { code: 130, sortie: `${r.stdout ?? ''}${r.stderr ?? ''}\nnpm ci interrompu (${signal})`, interrompu: true };
  if (r.error?.code === 'ETIMEDOUT') return { code: 124, sortie: `${r.stdout ?? ''}${r.stderr ?? ''}\ndélai dépassé (${DELAI_NPM_CI_MS / 60_000} min)` };
  if (r.error) return { code: 127, sortie: r.error.message };
  return { code: r.status ?? 1, sortie: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/**
 * Le signal qui a arrêté npm ci (Ctrl-C, kill), null sinon ou au délai : le garde l'a reçu (il rend 130 pour SIGINT, 143 pour SIGTERM, même quand npm,
 * qui l'a attrapé, sort en code 1 : revue du 11-12), npm en est mort, ou le garde lui-même.
 */
function signalRecu(r) {
  if (r.error?.code === 'ETIMEDOUT') return null;
  if (r.signal === 'SIGINT' || r.signal === 'SIGTERM') return r.signal;
  return r.status === 130 ? 'SIGINT' : r.status === 143 ? 'SIGTERM' : null;
}

/**
 * L1061 : `f` joué en survivant à SIGINT : Ctrl-C au terminal l'envoie à tout le groupe, npm compris, qui s'arrête (npmCi le rend `interrompu`) et le
 * run écrit son refus. Sans cela, le processus du run mourait pendant npm ci : état « en-cours » d'un run sans session, que --liste disait de reprendre
 * par --reponse. SIGTERM n'est pas retenu (revue du 10-12) : un signal reçu pendant spawnSync n'atteint jamais l'écouteur (la boucle d'événements est
 * bloquée, mesuré), et un `kill <pid>` du run seul, npm laissé finir, aurait été avalé : le run lançait sa session payante malgré l'arrêt demandé (un `kill -INT` du run seul reste avalé : aucun terminal ne l'envoie ainsi). Tué
 * par SIGTERM, le run laisse `lancement` dans son état (--liste : --clore puis relancer), comme un kill -9. L'écouteur ne vit que le temps de `f`.
 */
function survivreAuSignal(f) {
  const rien = () => {};
  process.on('SIGINT', rien);
  try {
    return f();
  } finally {
    process.off('SIGINT', rien);
  }
}

const secondes = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

/** Où le node_modules d'un dossier attend la fin du npm ci joué par la porte (caché : jamais parcouru par `dossiers`). */
export const MIS_DE_COTE = '.node_modules.avant-npm-ci';

/**
 * Npm ci vide node_modules avant d'installer ; en échec (réseau coupé, registre sans jeton, délai), l'arbre du lead resterait
 * sans dépendances. Le node_modules en place est donc mis de côté (renommé dans le même dossier, sans copie), npm ci installe à neuf, puis : réussi,
 * l'ancien est retiré ; en échec, l'installation partielle est retirée et l'ancien remis en place, utilisable comme avant la porte.
 */
function aCoteDeLAncien(dossier, f) {
  const nm = join(dossier, 'node_modules'), ancien = join(dossier, MIS_DE_COTE);
  if (!existsSync(nm)) return sansAncien(nm, f); // un dossier qui résout ses dépendances au-dessus n'a rien à mettre de côté
  try {
    rmSync(ancien, { recursive: true, force: true });
    renameSync(nm, ancien);
  } catch (e) {
    return { code: 126, sortie: `${nm} n'a pas pu être mis de côté (${e.message}) : npm ci n'est pas joué, pour ne pas le vider` };
  }
  let r = { code: 1, sortie: 'npm ci interrompu' };
  try {
    r = f();
    return r;
  } finally {
    if (r.code === 0) rmSync(ancien, { recursive: true, force: true });
    else {
      rmSync(nm, { recursive: true, force: true });
      renameSync(ancien, nm);
    }
  }
}

/** npm ci dans un dossier sans node_modules : en échec, l'installation partielle est retirée (le dossier résout de nouveau au-dessus, comme avant). */
function sansAncien(nm, f) {
  let r = { code: 1, sortie: 'npm ci interrompu' };
  try {
    r = f();
    return r;
  } finally {
    if (r.code !== 0) rmSync(nm, { recursive: true, force: true });
  }
}

/** Un node_modules mis de côté par un npm ci que la porte n'a pas vu finir (processus tué) : remis en place, l'installation inachevée retirée. */
function reprendreLesAnciens(dirs) {
  for (const d of dirs.filter((x) => existsSync(join(x, MIS_DE_COTE)))) {
    rmSync(join(d, 'node_modules'), { recursive: true, force: true });
    renameSync(join(d, MIS_DE_COTE), join(d, 'node_modules'));
  }
}

/** La cause d'un npm ci en échec (`ou` : dossier, code, temps, qui l'a joué), fin de sa sortie comprise ; L963 : `verrouRefuse` quand npm ci refuse
 * le verrou changé par le lot (un rouge du lot, la CI échouera pareil). */
function causeEchec(p, r, ou) {
  const fin = r.sortie.trimEnd().split('\n').slice(-FIN_SORTIE).map((l) => `      | ${l}`).join('\n');
  const cause = { probleme: `npm ci ${r.interrompu ? 'interrompu' : 'a échoué'} dans ${ou} parce que ${p.probleme}${fin ? ` :\n${fin}` : ''}`, remede: p.remede, ...(r.interrompu ? { interrompu: true } : {}) };
  return p.verrou && verrouRefuse(r.sortie) ? { ...cause, verrouRefuse: true } : cause;
}

/** Pourquoi la porte a joué npm ci dans `nom` : verrou changé par le lot (L963) ou node_modules en retard. */
const pourquoiNpmCi = (p, nom) => [p.ecarts ? `${nom}/node_modules en retard sur ${nom}/package-lock.json (${p.ecarts} écart(s))` : '',
  p.verrou ? `${nom}/package-lock.json changé par le lot (contre ${p.verrou})` : '',
  p.copie ? `${nom}/node_modules copié de l'arbre principal, installé depuis un autre ${nom}/package-lock.json (L1023)` : ''].filter(Boolean).join(', ');

/**
 * L'environnement de la porte, remis à niveau d'abord : `npm ci` joué dans chaque dossier dont node_modules est en retard sur package-lock.json, puis
 * l'environnement relu. Rend { problemes, remis, lignes } : `problemes`, ce qui reste périmé (rendu comme avant par lignesPerime), avec, si un npm ci a
 * échoué, sa cause (code et fin de sortie) en tête ; `remis`, les npm ci réussis ({ dossier, ecarts, ms }) ; `lignes`, ce que la porte en dit, préfixé par
 * `qui`, avec le temps ajouté, chacune passée aussi à `out` quand il est donné. Un dossier à jour ne voit jamais npm ci. `env`, `node`, `arbre` : comme
 * environnementPerime ; `lancer` (tests) remplace `npmCi` ; `par` : qui joue npm ci, dit dans la cause d'un échec
 * (« la porte » par défaut, « le lancement du run ») ; `nodeDAbord` (lancement et reprise d'un run) : un Node refusé rend sans jouer aucun npm ci, et un
 * Ctrl-C pendant npm ci l'arrête sans tuer le run (L1061) : sa cause porte `interrompu`. `attenteGardeMs` (tests) : ce qu'on attend d'un garde
 * encore vivant dans un dossier (attendreLesGardes).
 */
export function remettreANiveau(a) {
  const { qui, racine, env = process.env, node, arbre = racine, out = () => {}, lancer = npmCi, par = 'la porte', nodeDAbord = false, reference } = a;
  attendreLesGardes(dossiers(racine), a.attenteGardeMs); // un npm ci dont le lanceur vient d'être tué s'arrête : rien n'est remis en place sous lui
  reprendreLesAnciens(dossiers(racine));
  const o = { arbre, reference }, avant = environnementPerime(racine, env, node, o);
  const retard = avant.filter((p) => p.dossier);
  // Au lancement d'un run (`nodeDAbord`), un Node refusé l'est avant tout npm ci, qui ne changerait rien au refus ; la porte, elle,
  // remet node_modules à niveau quand même (la porte suivante, relancée sous le bon Node, n'a plus à le faire)
  if (!retard.length || (nodeDAbord && retard.length < avant.length)) return { problemes: avant, remis: [], lignes: [] };
  const remis = [], lignes = [], dire = (l) => { lignes.push(l); out(l); };
  for (const p of retard) {
    const nom = nomRelatif(racine, p.dossier), debut = Date.now(), jouer = () => lancer(p.dossier, env);
    const r = aCoteDeLAncien(p.dossier, () => (nodeDAbord ? survivreAuSignal(jouer) : jouer())), ms = Date.now() - debut;
    if (r.code !== 0) {
      const cause = causeEchec(p, r, `${nom} (code ${r.code}, ${secondes(ms)}), joué par ${par}`);
      dire(`${qui} : npm ci ${r.interrompu ? 'interrompu' : 'en échec'} dans ${nom} (code ${r.code}, ${secondes(ms)}), son node_modules d'avant remis en place — la porte n'est pas jouée`);
      // node_modules est celui d'avant (toujours en retard) : il n'est pas relu ; les dossiers non tentés et le Node restent dits.
      return { problemes: [cause, ...avant.filter((x) => x !== p && !remis.some((m) => m.dossier === x.dossier))], remis, lignes };
    }
    marquer(p.dossier); // L963 : installé depuis ce verrou, la porte suivante ne rejoue pas npm ci
    remis.push({ dossier: p.dossier, ecarts: p.ecarts, ms });
    dire(`${qui} : ${pourquoiNpmCi(p, nom)} : npm ci joué dans ${p.dossier} (${secondes(ms)})${p.verrou ? ', la porte joue sur les node_modules de ce verrou' : ''}`);
  }
  const total = remis.reduce((a, m) => a + m.ms, 0);
  if (remis.length > 1) dire(`${qui} : remise à niveau, temps ajouté à la porte : ${secondes(total)}`);
  return { problemes: environnementPerime(racine, env, node, o), remis, lignes };
}

/** Les lignes qui disent l'environnement périmé et sa remise à niveau, préfixées par `qui` (« verify --gate abc1234 », « porte du run »). */
export function lignesPerime(qui, problemes) {
  return [
    `${qui} : environnement périmé, rien n'est joué (ses rouges seraient trompeurs) :`,
    ...problemes.flatMap((p) => [`  - ${p.probleme}`, `    remise à niveau : ${p.remede}`]),
    `  (faux positif : ${JOUER_QUAND_MEME}=jouer joue la porte quand même)`,
  ];
}

/** L'environnement est-il à ignorer (CADENCE_PORTE_ENV=jouer) ? */
export const ignorerPerime = (env = process.env) => env[JOUER_QUAND_MEME] === 'jouer';
