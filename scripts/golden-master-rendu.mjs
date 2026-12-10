// Rendu du golden master : un contenu écrit sans rien perdre ni confondre (signes visibles, fin exacte), un binaire par sa taille et
// l'empreinte de son contenu, un fichier neuf ou photographié. Utilisé par scripts/golden-master.mjs, qui réexporte ces noms.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';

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

/** Un contenu brut, normalisé : un UTF-8 valide sans octet nul est un texte ; tout autre contenu, des octets (rien n'est perdu au décodage). */
export function contenuNormalise(brut, norm = IDENTITE) {
  const texte = brut.includes(0) ? undefined : brut.toString('utf8');
  return texte !== undefined && Buffer.from(texte, 'utf8').equals(brut) ? Buffer.from(norm.texte(texte), 'utf8') : norm.octets(brut);
}

/**
 * Ce qu'un fichier contient : { texte } (UTF-8 valide sans octet nul), { binaire, brut } (tout autre contenu : un octet invalide décodé deviendrait
 * le caractère de remplacement, et deux contenus différents se confondraient — L1043, second avis), { lien } (sa cible) ; `exec` dit le bit exécutable.
 */
export function entreeDe(p) {
  const st = lstatSync(p);
  if (st.isSymbolicLink()) return { lien: readlinkSync(p), exec: false };
  const brut = readFileSync(p);
  const texte = brut.includes(0) ? undefined : brut.toString('utf8');
  const fidele = texte !== undefined && Buffer.from(texte, 'utf8').equals(brut);
  return { ...(fidele ? { texte } : { binaire: binaire(brut), brut }), exec: (st.mode & 0o111) !== 0 };
}

/** Le rendu d'un binaire, sur son contenu normalisé quand l'entrée porte ses octets (`brut`). */
export const binaireNormalise = (entree, norm = IDENTITE) => (entree.brut ? binaire(norm.octets(entree.brut)) : entree.binaire);

export const memeEntree = (a, b) => a.texte === b.texte && a.binaire === b.binaire && a.lien === b.lien && a.exec === b.exec;

/**
 * Un fichier neuf (ou modifié) : son texte rendu (rendu()), ou au-delà de LIGNES_NEUF lignes rendues (skills copiés…) leur nombre et une empreinte du
 * contenu normalisé (`norm`) ; un binaire, sa taille et son empreinte normalisées ; un lien, sa cible. Ces deux derniers sur la ligne d'en-tête, hors du contenu.
 */
export function fichierNeuf(chemin, entree, { genre = 'neuf', marque = '', norm = IDENTITE } = {}) {
  const tete = `--- ${genre} : ${chemin}${marque}`;
  if (entree.lien !== undefined) return `${tete} (lien vers ${entree.lien})`;
  if (entree.binaire !== undefined) return `${tete} (${binaireNormalise(entree, norm)})`;
  const texte = rendu(entree.texte);
  const lignes = texte.split('\n').length;
  if (lignes <= LIGNES_NEUF) return `${tete}\n${texte}`;
  return `${tete} (${lignes} lignes, empreinte ${empreinte(norm.texte(entree.texte))})`;
}
