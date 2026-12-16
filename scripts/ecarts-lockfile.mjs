// (a) Les écarts entre le package-lock.json d'un dossier et ce que npm y a installé, lus par scripts/environnement-porte.mjs (porte de verify --gate,
// lancement, reprise et porte d'un cadence run). Sorti de environnement-porte.mjs par L1105 (borne de lignes), qui y ajoute ce que les versions seules
// ne voient pas : un paquet que le verrou a retiré, un paquet au même numéro venu d'une autre archive. JavaScript sans dépendance ; sa déclaration
// est ecarts-lockfile.d.mts.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const lireJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

const nomDe = (cle) => cle.slice(cle.lastIndexOf('node_modules/') + 'node_modules/'.length);

/**
 * (a) Les paquets dont la version installée n'est pas celle de package-lock.json, et ceux que le lockfile demande sans qu'ils soient installés
 * (hors optionnels). Deux lectures réunies : node_modules/.package-lock.json (écrit par npm à chaque installation, tous les paquets), et le
 * package.json installé de chaque dépendance directe (node_modules/<nom>/package.json), qui ne dépend pas du lockfile caché : celui-ci peut dire
 * à jour un paquet installé à un autre majeur que le lockfile. L1105 : dans le lockfile caché, aussi les paquets que le verrou a retirés, et ceux
 * installés au même numéro depuis une autre archive (autreArchive) : deux verrous qui ne diffèrent que par là ne se confondent plus. [] quand
 * node_modules est à jour ou qu'on ne peut rien en dire (pas de node_modules, pas de lockfile v2+).
 */
export function ecartsLockfile(dossier) {
  const verrou = lireJson(join(dossier, 'package-lock.json'));
  if (!verrou?.packages) return [];
  if (!existsSync(join(dossier, 'node_modules'))) return ecartsResolus(dossier, verrou);
  const ecarts = ecartsDuCache(verrou, lireJson(join(dossier, 'node_modules', '.package-lock.json')));
  for (const nom of directes(verrou)) {
    const cle = `node_modules/${nom}`, voulu = verrou.packages[cle];
    if (!voulu || ecarts.has(cle)) continue;
    const e = ecart(cle, voulu, installeDirect(dossier, nom));
    if (e) ecarts.set(cle, e);
  }
  return [...ecarts.values()];
}

/** Les écarts lus dans le lockfile caché de npm (`cache`), par clé : chaque paquet du verrou, puis (L1105) chaque paquet installé que le verrou a retiré. */
function ecartsDuCache(verrou, cache) {
  const ecarts = new Map();
  if (!cache?.packages) return ecarts;
  for (const [cle, voulu] of Object.entries(verrou.packages)) {
    const e = ecart(cle, voulu, cache.packages[cle]);
    if (e) ecarts.set(cle, e);
  }
  for (const [cle, installe] of Object.entries(cache.packages)) {
    if (!verrou.packages[cle] && cle.includes('node_modules/') && !installe.link && !installe.inBundle) ecarts.set(cle, `${nomDe(cle)} ${installe.version ?? '?'} installé, absent du lockfile`);
  }
  return ecarts;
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
  if (voulu.version && installe.version !== voulu.version) return `${nomDe(cle)} ${installe.version ?? '?'} installé, ${voulu.version} au lockfile`;
  const autre = autreArchive(voulu, installe);
  return autre ? `${nomDe(cle)} ${installe.version ?? '?'} installé depuis une autre archive que celle du lockfile (${autre})` : null;
}

/**
 * L1105 : au même numéro, le paquet installé (lu dans le lockfile caché) vient-il d'une autre archive que celle du verrou ? L'intégrité quand les
 * deux la portent (une source différente, un miroir du registre, ne compte pas : même archive) ; sinon (dépendance git, passée du registre à git),
 * la source (`resolved`, commit compris). Rend ce qui diffère, ou null ; rien n'est jugé quand l'un des deux ne dit rien (package.json installé seul).
 */
function autreArchive(voulu, installe) {
  if (voulu.integrity && installe.integrity) return voulu.integrity === installe.integrity ? null : 'intégrité différente';
  if (!voulu.resolved || !installe.resolved) return null;
  return voulu.resolved === installe.resolved ? null : `source ${installe.resolved}, ${voulu.resolved} au lockfile`;
}
