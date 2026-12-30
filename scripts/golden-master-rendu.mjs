// Rendu du golden master : un contenu écrit sans rien perdre ni confondre (signes visibles, fin exacte), un binaire par sa taille et
// l'empreinte de son contenu, un fichier neuf ou photographié. Utilisé par scripts/golden-master.mjs, qui réexporte ces noms.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join, relative } from 'node:path';

const LIGNES_NEUF = 60;

export const empreinte = (texte) => createHash('sha256').update(texte).digest('base64url').slice(0, 22);

/** Les signes du rendu : `␛` échappe chacun d'eux quand il est dans le contenu (`␛␤` est le caractère ␤ écrit par la commande, `␤` une ligne vide finale). */
const SIGNES = /[␛␤␠␉␄]/g;
/** `␄` ouvre une ligne qui n'est pas du contenu (le contenu l'écrit `␛␄`) : texte vide, absence du saut de ligne final. */
export const VIDE = '␄ vide';
export const SANS_SAUT_FINAL = '␄ sans saut de ligne final';

/** Les signes du rendu présents dans le contenu, échappés : un contenu ne se confond jamais avec un signe. */
export const echapper = (texte) => texte.replace(SIGNES, (c) => `␛${c}`);

/**
 * Un texte tel qu'il est écrit, pour un bloc qui finit par son propre saut de ligne : le saut de ligne final est retiré (le bloc le remet), son
 * absence est dite (SANS_SAUT_FINAL), chaque ligne vide en fin de texte est rendue visible (`␤`), un texte vide est dit VIDE. Le texte reçu est déjà
 * échappé (rendu() le fait) : `␤` et `␄` n'y sont que des signes.
 */
export function exact(texte) {
  if (texte === '') return VIDE;
  if (!texte.endsWith('\n')) return `${texte}\n${SANS_SAUT_FINAL}`;
  if (texte === '\n') return '␤';
  const corps = texte.slice(0, -1);
  let fin = corps.length;
  while (corps[fin - 1] === '\n') fin--;
  return corps.slice(0, fin) + '\n␤'.repeat(corps.length - fin);
}

/** Les blancs de fin de ligne rendus visibles (`␠` espace, `␉` tabulation) : gardés sans laisser de blanc en fin de ligne dans test/golden/. */
export function blancsVisibles(texte) {
  const ligne = (l) => {
    let fin = l.length;
    while (l[fin - 1] === ' ' || l[fin - 1] === '\t') fin--;
    return l.slice(0, fin) + [...l.slice(fin)].map((c) => (c === ' ' ? '␠' : '␉')).join('');
  };
  return texte.split('\n').map(ligne).join('\n');
}

/** Un contenu (sortie, fichier, diff, commits) rendu sans rien perdre ni confondre : signes échappés, blancs de fin de ligne visibles, fin exacte. */
export const rendu = (texte) => exact(blancsVisibles(echapper(texte)));

/** Un binaire : sa taille et l'empreinte de son CONTENU (deux binaires différents ne se confondent jamais, même de même taille). */
export const binaire = (brut) => `binaire, ${brut.length} octets, empreinte ${empreinte(brut)}`;

/**
 * La normalisation appliquée à un contenu avant son empreinte (L1043) : `texte` pour une chaîne, `octets` pour un binaire. Sans elle (IDENTITE), un
 * chemin absolu ou la version du paquet écrits dans un fichier changeraient l'empreinte à chaque machine ou publication.
 */
export const IDENTITE = { texte: (t) => t, octets: (b) => b };

/**
 * Le texte d'un contenu brut s'il en est un fidèle : UTF-8 valide sans octet nul (décodé puis réencodé, il redonne les mêmes octets) ; sinon
 * undefined. Le seul critère du rendu (entreeDe) et de l'empreinte (contenuNormalise) : un octet invalide décodé deviendrait le caractère de
 * remplacement, et deux contenus différents se confondraient (L1043, second avis).
 */
export function texteFidele(brut) {
  if (brut.includes(0)) return undefined;
  const texte = brut.toString('utf8');
  return Buffer.from(texte, 'utf8').equals(brut) ? texte : undefined;
}

/** Un contenu brut, normalisé : un texte fidèle (texteFidele) est normalisé comme un texte ; tout autre contenu, comme des octets. */
export function contenuNormalise(brut, norm = IDENTITE) {
  const texte = texteFidele(brut);
  return texte !== undefined ? Buffer.from(norm.texte(texte), 'utf8') : norm.octets(brut);
}

/**
 * Ce qu'un chemin contient : { texte } (texteFidele), { binaire, brut } (tout autre contenu), { lien } (sa cible ; `lienBrut` porte ses octets
 * quand elle n'est pas un texte fidèle : deux cibles FE et FD ne se confondent pas — revue L1043), { dossier } (un dépôt git imbriqué que
 * `ls-files --others` rend comme « sub/ » : jamais lu comme un fichier) ; `exec` dit le bit exécutable.
 */
export function entreeDe(p) {
  const st = lstatSync(p);
  if (st.isSymbolicLink()) {
    const cible = readlinkSync(p, { encoding: 'buffer' });
    const texte = texteFidele(cible);
    return texte !== undefined ? { lien: texte, exec: false } : { lien: '', lienBrut: cible, exec: false };
  }
  if (st.isDirectory()) return { dossier: true, exec: false };
  const brut = readFileSync(p);
  const texte = texteFidele(brut);
  return { ...(texte !== undefined ? { texte } : { binaire: binaire(brut), brut }), exec: (st.mode & 0o111) !== 0 };
}

/**
 * Un lien tel qu'il s'écrit : « lien vers <cible> » en clair, ou « lien, cible non UTF-8 : » et les octets normalisés de sa cible (taille et
 * empreinte) quand elle n'est pas un texte fidèle ; une cible en texte ne peut pas imiter cette seconde forme (« lien, » contre « lien vers »).
 */
export const lienVu = (entree, norm = IDENTITE) =>
  (entree.lienBrut ? `lien, cible non UTF-8 : ${binaire(norm.octets(entree.lienBrut))}` : `lien vers ${entree.lien}`);

/**
 * Un nom de fichier sur une seule ligne : les signes du rendu échappés, puis chaque saut de ligne écrit `␤` (revue L1043 : un nom qui contient
 * « \n--- binaire : y » ne fabrique pas une ligne d'en-tête). Deux noms différents restent différents.
 */
export const nomVisible = (nom) => echapper(nom).replace(/\n/g, '␤');

/** Le rendu d'un binaire, sur son contenu normalisé quand l'entrée porte ses octets (`brut`). */
export const binaireNormalise = (entree, norm = IDENTITE) => (entree.brut ? binaire(norm.octets(entree.brut)) : entree.binaire);

export const memeEntree = (a, b) =>
  a.texte === b.texte && a.binaire === b.binaire && a.lien === b.lien && a.dossier === b.dossier && a.exec === b.exec
  && (a.lienBrut === b.lienBrut || (a.lienBrut !== undefined && b.lienBrut !== undefined && a.lienBrut.equals(b.lienBrut)));

/** Les fichiers sous `dir` : { chemin relatif → entrée (entreeDe) }. */
export function fichiersSous(dir, garder = () => true) {
  const out = {};
  const parcourir = (d) => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const rel = relative(dir, p);
      if (!garder(rel)) continue;
      if (lstatSync(p).isDirectory()) parcourir(p);
      else out[rel] = entreeDe(p);
    }
  };
  parcourir(dir);
  return out;
}

/** Deux relevés de fichiersSous égaux : mêmes chemins, mêmes contenus à l'octet, mêmes liens, même bit exécutable. */
export function memesFichiers(a, b) {
  const chemins = Object.keys(a);
  return chemins.length === Object.keys(b).length && chemins.every((f) => b[f] !== undefined && memeEntree(a[f], b[f]));
}

/**
 * Un fichier neuf (ou modifié) : son texte rendu (rendu()), ou au-delà de LIGNES_NEUF lignes rendues (skills copiés…) leur nombre et une empreinte du
 * contenu normalisé (`norm`) ; un binaire, sa taille et son empreinte normalisées ; un lien, sa cible (lienVu) ; un dépôt git imbriqué non suivi. Ces derniers sur la ligne d'en-tête, hors du contenu.
 */
export function fichierNeuf(chemin, entree, { genre = 'neuf', marque = '', norm = IDENTITE } = {}) {
  const tete = `--- ${genre} : ${nomVisible(chemin)}${marque}`;
  if (entree.lien !== undefined) return `${tete} (${lienVu(entree, norm)})`;
  if (entree.dossier) return `${tete} (dépôt git imbriqué, .git non lu)`;
  if (entree.binaire !== undefined) return `${tete} (${binaireNormalise(entree, norm)})`;
  const texte = rendu(entree.texte);
  const lignes = texte.split('\n').length;
  if (lignes <= LIGNES_NEUF) return `${tete}\n${texte}`;
  return `${tete} (${lignes} lignes, empreinte ${empreinte(norm.texte(entree.texte))})`;
}
