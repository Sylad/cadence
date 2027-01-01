// (a) Les écarts entre le package-lock.json d'un dossier et ce que npm y a installé, lus par scripts/environnement-porte.mjs (porte de verify --gate,
// lancement, reprise et porte d'un cadence run). Sorti de environnement-porte.mjs par L1105 (borne de lignes), qui y ajoute ce que les versions seules
// ne voient pas : un paquet que le verrou a retiré, un paquet au même numéro venu d'une autre archive. JavaScript sans dépendance ; sa déclaration
// est ecarts-lockfile.d.mts.
import { existsSync, lstatSync, readFileSync, realpathSync, readlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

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
 * (hors optionnels, liens compris). Deux lectures réunies : node_modules/.package-lock.json (écrit par npm à chaque installation, tous les paquets), et le
 * package.json installé de chaque dépendance directe (node_modules/<nom>/package.json), qui ne dépend pas du lockfile caché : celui-ci peut dire
 * à jour un paquet installé à un autre majeur que le lockfile. L1105 : dans le lockfile caché, aussi les paquets que le verrou a retirés, et ceux
 * installés au même numéro depuis une autre archive (autreArchive) : deux verrous qui ne diffèrent que par là ne se confondent plus. Revue L1105 :
 * aussi les liens (workspace, dépendance file:) ajoutés, retirés ou vers une autre cible (ecartLien), et l'archive de ce qu'un sous-projet résout
 * au-dessus (lockfile caché du node_modules où Node le trouve). [] quand node_modules est à jour ou qu'on ne peut rien en dire (pas de
 * node_modules, pas de lockfile v2+). Aucune URL n'y est écrite avec ses identifiants (sansSecrets). Revue r2 : chaque dépendance directe et
 * chaque lien de premier niveau du verrou sont relus sur le disque, lien compris (ecartDisque) : le lockfile caché peut dire en place un lien
 * supprimé, et un sous-projet sans node_modules n'a que le disque. L1200, `apresCi` : npm ci vient de réussir dans ce dossier (marquerSautes).
 */
export function ecartsLockfile(dossier, { apresCi = false } = {}) {
  const verrou = lireJson(join(dossier, 'package-lock.json'));
  if (!verrou?.packages) return [];
  if (apresCi) marquerSautes(verrou.packages);
  const caches = new Map();
  if (!existsSync(join(dossier, 'node_modules'))) return ecartsResolus(dossier, verrou, caches);
  const ecarts = ecartsDuCache(verrou, lireJson(join(dossier, 'node_modules', '.package-lock.json')));
  for (const nom of new Set([...directes(verrou), ...liens(verrou)])) {
    const cle = `node_modules/${nom}`, voulu = verrou.packages[cle];
    if (!voulu || ecarts.has(cle)) continue;
    const e = ecartDisque(dossier, cle, voulu, installeDirect(dossier, nom, caches));
    if (e) ecarts.set(cle, e);
  }
  return [...ecarts.values()];
}

/**
 * Les écarts lus dans le lockfile caché de npm (`cache`), par clé : chaque paquet du verrou, puis (L1105) chaque paquet installé que le verrou a
 * retiré, lien compris (revue L1105 : npm recopie les liens du verrou à l'identique dans son lockfile caché, `resolved` et `link`).
 */
function ecartsDuCache(verrou, cache) {
  const ecarts = new Map();
  if (!cache?.packages) return ecarts;
  for (const [cle, voulu] of Object.entries(verrou.packages)) {
    const e = voulu.link ? ecartLien(cle, voulu, cache.packages[cle]) : ecart(cle, voulu, cache.packages[cle]);
    if (e) ecarts.set(cle, e);
  }
  for (const [cle, installe] of Object.entries(cache.packages)) {
    if (verrou.packages[cle] || !cle.includes('node_modules/') || installe.inBundle) continue;
    ecarts.set(cle, `${nomDe(cle)} ${installe.link ? `installé (lien vers ${installe.resolved ?? '?'})` : `${installe.version ?? '?'} installé`}, absent du lockfile`);
  }
  return ecarts;
}

/**
 * L1200 : npm ci vient de réussir depuis ce verrou : un lien qu'il n'a pas posé et dont la cible est `optional` (autre système, script d'installation en
 * échec, omit=optional) est sauté, pas absent. npm n'écrit `optional` que sur l'entrée de la cible (`resolved`), jamais sur celle du lien ;
 * `devOptional` ne compte pas : une dépendance de dev obligatoire le porte aussi. Avant ce npm ci, rien ne distingue ce lien d'un lien à poser (verrou
 * récupéré, lien supprimé, script corrigé) : son absence reste un écart, qui fait jouer npm ci (revue).
 */
function marquerSautes(packages) {
  for (const p of Object.values(packages)) if (p.link) p.saute = Boolean(packages[p.resolved]?.optional);
}

/** Revue L1105 : l'écart d'un lien du verrou (workspace, dépendance file:) à ce que dit le lockfile caché ; null s'il pointe au même endroit. */
function ecartLien(cle, voulu, installe) {
  if (!cle.includes('node_modules/')) return null;
  const nom = nomDe(cle), cible = voulu.resolved ?? '?';
  if (!installe) return voulu.saute ? null : `${nom} absent (lien vers ${cible} au lockfile)`;
  if (!installe.link) return `${nom} ${installe.version ?? '?'} installé, lien vers ${cible} au lockfile`;
  return installe.resolved === voulu.resolved ? null : `${nom} lien vers ${installe.resolved ?? '?'} installé, vers ${cible} au lockfile`;
}

/**
 * Un dossier sans node_modules d'un monorepo aux dépendances remontées résout ses paquets dans un node_modules au-dessus, qui peut être en retard
 * sur son propre verrou (frontend résout yaml 2.8.2 à la racine, son verrou demande 2.9.0).
 * Chaque dépendance directe que Node résout est comparée au verrou. L1061 : dès qu'une dépendance directe est résolue (le dossier vit de l'installation
 * du dessus), une autre que rien ne résout est absente, comme dans un node_modules à lui ; quand aucune ne l'est, le dossier n'est pas jugé (un
 * sous-projet jamais installé).
 */
function ecartsResolus(dossier, verrou, caches) {
  const lus = directes(verrou).map((nom) => ({ cle: `node_modules/${nom}`, voulu: verrou.packages[`node_modules/${nom}`], installe: installeDirect(dossier, nom, caches) }))
    .filter((x) => x.voulu);
  if (!lus.some((x) => x.installe)) return [];
  return lus.flatMap((x) => {
    const e = ecartDisque(dossier, x.cle, x.voulu, x.installe);
    return e ? [e] : [];
  });
}

/** Les dépendances directes déclarées à la racine du lockfile (dependencies, devDependencies, optionalDependencies). */
function directes(verrou) {
  const racine = verrou.packages[''] ?? {};
  return [...new Set(['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(racine[k] ?? {})))];
}

/** Revue r2 : les liens de premier niveau du verrou (`node_modules/<nom>`, workspace ou dépendance file:), dépendances directes de la racine ou non. */
function liens(verrou) {
  return Object.entries(verrou.packages).filter(([cle, p]) => p.link && cle.startsWith('node_modules/') && !cle.includes('/node_modules/')).map(([cle]) => nomDe(cle));
}

/** Le chemin réel de `chemin`, liens symboliques suivis ; undefined quand il n'existe pas (lien pendant compris). */
const reelDe = (chemin) => {
  try {
    return realpathSync(chemin);
  } catch {
    return undefined;
  }
};

/**
 * Revue r2 : le dossier `chemin` d'un paquet installé est-il un lien de workspace ou de dépendance file: ? Un lien symbolique (jonction comprise) dont
 * la cible, dite depuis `depuis` (le dossier du node_modules), ne passe par aucun node_modules (le magasin d'un gestionnaire de paquets n'est pas un
 * lien du verrou ; un projet lui-même rangé sous un node_modules garde ses liens). Rend sa cible réelle, sinon undefined.
 */
function cibleDuLien(chemin, depuis) {
  try {
    if (!lstatSync(chemin).isSymbolicLink()) return undefined;
  } catch {
    return undefined;
  }
  const reel = reelDe(chemin);
  return reel && !relative(reelDe(depuis) ?? depuis, reel).split(sep).includes('node_modules') ? reel : undefined;
}

/**
 * Le paquet `nom` tel que Node le trouve depuis `dossier` : son package.json sous le node_modules le plus proche en remontant les dossiers (un node_modules
 * qui ne garde que des caches, comme v2/ de cadence, laisse Node le chercher au-dessus) ; undefined s'il n'est nulle part. Un package.json illisible
 * n'est pas jugé. Revue L1105 : son archive (intégrité, source) est lue dans le lockfile caché de ce node_modules (lu une fois par `caches`), seulement
 * quand il y porte la même version que le package.json installé (un lockfile caché en retard ne dit rien de ce qui est là). Revue r2 : un lien sur
 * le disque est rendu comme tel (`link`, sa cible réelle `reel`, et `resolved`, la cible dite depuis `dossier`), quoi qu'en dise le lockfile caché.
 */
function installeDirect(dossier, nom, caches) {
  for (let d = resolve(dossier); ; d = dirname(d)) {
    const f = join(d, 'node_modules', nom, 'package.json');
    if (existsSync(f)) return paquetLu(dossier, d, nom, lireJson(f), caches);
    if (dirname(d) === d) return undefined;
  }
}

/** Le paquet `nom` trouvé sous `d`/node_modules, son package.json lu (`pj`) : lien du disque, sinon version et archive du lockfile caché (installeDirect). */
function paquetLu(dossier, d, nom, pj, caches) {
  if (!pj) return { version: undefined, illisible: true };
  const nm = join(d, 'node_modules'), reel = cibleDuLien(join(nm, nom), d);
  if (reel) {
    const resolved = relative(reelDe(dossier) ?? dossier, reel).split(sep).join('/');
    return { version: pj.version, link: true, reel, absolu: isAbsolute(readlinkSync(join(nm, nom))), resolved };
  }
  if (!caches.has(nm)) caches.set(nm, lireJson(join(nm, '.package-lock.json'))?.packages ?? {});
  const lu = caches.get(nm)[`node_modules/${nom}`];
  return lu && lu.version === pj.version ? { version: pj.version, integrity: lu.integrity, resolved: lu.resolved } : { version: pj.version };
}

/** L'écart d'un paquet du lockfile (`voulu`) à ce qui est installé ; null s'il n'y en a pas, ou si le paquet n'est pas une dépendance installée par npm. */
function ecart(cle, voulu, installe) {
  if (!cle.includes('node_modules/') || voulu.link || voulu.inBundle) return null;
  if (!installe) return voulu.optional || voulu.devOptional ? null : `${nomDe(cle)} absent (${voulu.version ?? '?'} au lockfile)`;
  return installe.illisible ? null : ecartInstalle(nomDe(cle), voulu, installe);
}

/** Le vrai chemin `reel` finit comme la cible `voulu` du verrou, ses `../` de tête ôtés (`../voisin` : `…/voisin`). */
const memeFin = (reel, voulu) => { const fin = voulu.replace(/^(\.\.?\/)+/, ''); return /[^./]/.test(fin) && reel.split(sep).join('/').endsWith(`/${fin}`); };

/**
 * Revue r2 : l'écart d'un paquet du lockfile à ce que Node trouve sur le disque (`installe`, rendu par installeDirect), lien compris : un lien du
 * verrou absent, remplacé par un vrai dossier, ou vers un autre dossier que le sien (`resolved`, relatif au dossier du verrou). L1239 : une cible du
 * verrou qui n'existe pas depuis ce dossier (`../voisin`, lu dans le worktree d'un run) ne contredit pas un lien absolu vivant de même fin de
 * chemin (`…/voisin`), posé par cadence (liens-sortants.mjs ; npm les écrit relatifs) : npm ci le ferait mort. Une autre cible reste un écart.
 */
function ecartDisque(dossier, cle, voulu, installe) {
  if (!voulu.link) return ecart(cle, voulu, installe);
  const nom = nomDe(cle), cible = voulu.resolved ?? '?';
  if (!installe) return voulu.saute ? null : `${nom} absent (lien vers ${cible} au lockfile)`;
  if (installe.illisible) return null;
  if (!installe.link) return `${nom} ${installe.version ?? '?'} installé, lien vers ${cible} au lockfile`;
  if (!voulu.resolved) return null;
  const attendu = reelDe(resolve(dossier, voulu.resolved));
  if (installe.reel === attendu || (!attendu && installe.absolu && memeFin(installe.reel, voulu.resolved))) return null;
  return `${nom} lien vers ${installe.resolved} installé, vers ${cible} au lockfile`;
}

/** L'écart d'un paquet installé (lien compris, revue L1105) au paquet du lockfile `voulu`, qui n'est pas un lien ; null s'il n'y en a pas. */
function ecartInstalle(nom, voulu, installe) {
  if (installe.link) return `${nom} installé en lien vers ${installe.resolved ?? '?'}, ${voulu.version ?? '?'} au lockfile`;
  if (voulu.version && installe.version !== voulu.version) return `${nom} ${installe.version ?? '?'} installé, ${voulu.version} au lockfile`;
  const autre = autreArchive(voulu, installe);
  return autre ? `${nom} ${installe.version ?? '?'} installé depuis une autre archive que celle du lockfile (${autre})` : null;
}

/**
 * L1105 : au même numéro, le paquet installé (lu dans le lockfile caché) vient-il d'une autre archive que celle du verrou ? L'intégrité quand les
 * deux la portent (une source différente, un miroir du registre, ne compte pas : même archive) ; sinon (dépendance git, passée du registre à git),
 * la source (`resolved`, commit compris). Rend ce qui diffère, ou null ; rien n'est jugé quand l'un des deux ne dit rien (package.json installé seul).
 * Revue L1105 : les sources se comparent sans l'utilisateur de leur URL (un jeton renouvelé ne change pas l'archive) et se disent sans identifiants.
 * Revue r2 : la comparaison garde la valeur des paramètres, que le masque efface (`?objectKey=a` et `?objectKey=b` sont deux archives) ; quand
 * seules des valeurs masquées diffèrent, l'écart nomme ces paramètres sans leur valeur.
 */
function autreArchive(voulu, installe) {
  if (voulu.integrity && installe.integrity) return memeIntegrite(voulu.integrity, installe.integrity) === false ? 'intégrité différente' : null;
  if (!voulu.resolved || !installe.resolved) return null;
  const brutV = sansUtilisateur(voulu.resolved), brutI = sansUtilisateur(installe.resolved);
  if (brutV === brutI) return null;
  const v = sansSecrets(voulu.resolved), i = sansSecrets(installe.resolved);
  return v === i ? `source ${i}, même adresse au lockfile à la valeur masquée près de ${parametresDifferents(brutV, brutI).join(', ')}` : `source ${i}, ${v} au lockfile`;
}

/** Les paramètres (`nom=valeur`) de l'URL d'un mot, et ce qui les entoure. */
function parametres(mot) {
  const q = mot.indexOf('?');
  if (q < 0) return { avant: mot, liste: [], apres: '' };
  const h = mot.indexOf('#', q) < 0 ? mot.length : mot.indexOf('#', q);
  return { avant: mot.slice(0, q + 1), liste: mot.slice(q + 1, h).split('&'), apres: mot.slice(h) };
}

/** Les noms des paramètres de deux URL dont la valeur diffère, rang par rang, une fois chacun. */
function parametresDifferents(a, b) {
  const la = parametres(a).liste, lb = parametres(b).liste;
  return [...new Set(la.flatMap((p, k) => (p === lb[k] ? [] : [p.split('=')[0]])))];
}

const FORCE = ['sha512', 'sha384', 'sha256', 'sha1'];
/** Les empreintes d'une intégrité SRI (« sha1-… sha512-… »), par algorithme. */
const empreintes = (sri) => sri.trim().split(/\s+/).reduce((m, x) => {
  const i = x.indexOf('-');
  if (i > 0) m.set(x.slice(0, i), [...(m.get(x.slice(0, i)) ?? []), x.slice(i + 1).split('?')[0]]);
  return m;
}, new Map());

/**
 * Revue L1105 : deux intégrités SRI désignent-elles la même archive ? Comparées sur l'algorithme le plus fort qu'elles ont en commun (un vieux
 * verrou en sha1 et un lockfile caché en sha512 ne se contredisent pas) ; null quand elles n'en ont aucun : rien n'est jugé.
 */
function memeIntegrite(a, b) {
  const ea = empreintes(a), eb = empreintes(b), algo = FORCE.find((x) => ea.has(x) && eb.has(x));
  return algo ? ea.get(algo).some((h) => eb.get(algo).includes(h)) : null;
}

const CLE_SECRETE = /token|auth|key|secret|sig|pass|cred|jwt|bearer|pwd/i;
/** L1377 : les secrets hors d'une URL : un en-tête d'autorisation (`Bearer x`, `Authorization: Basic x`), une valeur affectée à un nom de secret (`.npmrc`,
 * variable) ; « token: » suivi d'un mot n'en est pas un. */
const HORS_URL = [/(\bbearer\s+)[^\s"',;]+/gi, /(\bauthorization\s*[:=]\s*\S+\s+)[^\s"',;]+/gi,
  /((?:token|_auth|password|passwd|secret|apikey|api_key)\s*=\s*["']?)[^\s"'&#;,]+/gi, /((?:_auth|_authtoken|password|passwd)["']?\s*:\s*["']?)[^\s"'&#;,]+/gi];
/**
 * Revue L1105 : `texte` sans les identifiants de ses URL — l'utilisateur et son mot de passe (`https://***@` ; revue r2 : nom compris,
 * l'utilisateur d'une URL ssh, `git@`, reste lisible) et valeur d'un paramètre de jeton (`?token=***`). Pour une cause écrite dans l'état d'un run.
 */
export function sansSecrets(texte) {
  const sansUrl = texte.split(/(\s+)/).map((mot) => sansParametreSecret(sansUtilisateur(mot))).join('');
  return HORS_URL.reduce((t, forme) => t.replace(forme, '$1***'), sansUrl);
}

/**
 * `texte` sans l'utilisateur de ses URL (`schéma://qui@hôte`), mot de passe compris. Revue r2 : tout ce qui précède `@` est masqué (un jeton se met
 * aussi bien dans le nom, `https://ghp_…:x-oauth-basic@`, que dans le mot de passe) ; seul le nom d'utilisateur d'une URL ssh reste, sans son mot de
 * passe. Chaque URL du texte est lue, même collée à une autre ; l'hôte finit à `/`, `?`, `#` ou une espace (un `@` plus loin n'est pas le sien).
 */
function sansUtilisateur(texte) {
  let rendu = '', reste = texte;
  for (let i = reste.indexOf('://'); i >= 0; i = reste.indexOf('://')) {
    const debut = i + 3, borne = reste.slice(debut).search(/[/?#\s]/), fin = borne < 0 ? reste.length : debut + borne;
    const at = reste.slice(debut, fin).lastIndexOf('@');
    rendu += at < 0 ? reste.slice(0, fin) : `${reste.slice(0, debut)}${masqueUtilisateur(reste.slice(0, i), reste.slice(debut, debut + at))}@`;
    reste = reste.slice(at < 0 ? fin : debut + at + 1);
  }
  return rendu + reste;
}

/** Ce qui s'écrit à la place de l'utilisateur `qui` d'une URL : `***`, ou son nom seul (sans mot de passe) quand le schéma finit par ssh. */
function masqueUtilisateur(avant, qui) {
  if (!/ssh$/i.test(avant)) return '***';
  const deux = qui.indexOf(':');
  return deux < 0 ? qui : `${qui.slice(0, deux)}:***`;
}

/** Un mot dont les paramètres d'URL au nom de jeton (CLE_SECRETE) ont leur valeur masquée. */
function sansParametreSecret(mot) {
  const { avant, liste, apres } = parametres(mot);
  return `${avant}${liste.map((p) => {
    const e = p.indexOf('=');
    return e > 0 && e < p.length - 1 && CLE_SECRETE.test(p.slice(0, e)) ? `${p.slice(0, e)}=***` : p;
  }).join('&')}${apres}`;
}
