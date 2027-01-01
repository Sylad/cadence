// L1347 : les formats et les coupes des textes que le serveur écrit pour la page de la salle (docs/salle.md, « Places »). Des fonctions pures.

/** L'espace insécable des heures, des durées et de la ponctuation double. */
const NB = '\u00a0';

/** « : », « ; »… : l'espace d'avant « % », « : », « ? » et « ! » est insécable. */
export const typo = (s: string): string => s.replace(/ (?=[%:?!])/g, NB);

const deux = (n: number) => String(n).padStart(2, '0');

/** « 13 h 05 », heure locale. */
export function heureDite(iso: string): string {
  const d = new Date(iso);
  return `${d.getHours()}${NB}h${NB}${deux(d.getMinutes())}`;
}

/** « 0 min », « 45 min », « 1 h 10 », « 2 h », puis « 1 j », « 1 j 2 h » à partir de 24 h. */
export function dureeDite(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000)), h = Math.floor(min / 60);
  if (h >= 24) return `${Math.floor(h / 24)}${NB}j${h % 24 ? `${NB}${h % 24}${NB}h` : ''}`;
  if (!h) return `${min} min`;
  return `${h}${NB}h${min % 60 ? `${NB}${deux(min % 60)}` : ''}`;
}

/** « 1 lot », « 3 lots » : `pluriel` à partir de 2. */
export const compte = (n: number, singulier: string, pluriel = `${singulier}s`): string => `${n} ${n > 1 ? pluriel : singulier}`;

/** Les heures « 14:20 » d'un texte, écrites « 14 h 20 ». */
export const heuresDites = (s: string): string => s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, `$1${NB}h${NB}$2`);

const RAISON_MAX = 90;

/** `texte` coupé au dernier mot entier qui tient avec « … » dans `max` signes ; un seul mot trop long est coupé net. */
function auMot(texte: string, max: number): string {
  if (texte.length <= max) return texte;
  const tete = texte.slice(0, max - 1), i = texte[max - 1] === ' ' ? tete.length : tete.lastIndexOf(' ');
  return `${(i > 0 ? tete.slice(0, i) : tete).trimEnd()}…`;
}

/** « 30 fichier(s) » → « 30 fichiers », « 1 fichier(s) » → « 1 fichier » : le dernier nombre écrit avant décide, sans nombre c'est un pluriel. */
const accorder = (s: string): string => s.replace(/\(s\)/g, (_, i: number) => {
  const n = s.slice(0, i).match(/\d+/g)?.at(-1);
  return n !== undefined && Number(n) <= 1 ? '' : 's';
});

/** Le premier de `noms` qui ouvre `s`, suivi de « : », ôté avec lui. */
function sansNom(s: string, noms: readonly string[]): string {
  for (const n of noms) {
    const suite = n && s.startsWith(n) ? /^\s*:\s*/.exec(s.slice(n.length)) : null;
    if (suite) return s.slice(n.length + suite[0].length);
  }
  return s;
}

/**
 * Une raison, ou le texte court d'une livraison bloquée, tels que la page les écrit. Dans cet ordre : sans le nom de projet ou de machine (`noms`) qui
 * l'ouvre, ni `rc=N` ; « (s) » accordé ; sans « la session » en tête ; coupée au premier « — », « ( » ou « : » précédé d'une espace ; 90 signes au plus.
 */
export function raisonCourte(texte: string, noms: readonly string[] = []): string {
  const sansTete = accorder(sansNom(texte.trim(), noms).replace(/^rc=\S+[\s:—]*/, '')).replace(/^la session\s+/i, '');
  const coupe = sansTete.search(/\s[—(:]/);
  return typo(auMot((coupe >= 0 ? sansTete.slice(0, coupe) : sansTete).trim(), RAISON_MAX));
}

/** Un titre court : sans préfixe de ticket (« #100 (…) : »), coupé au premier « — », « ; », « ( » ou « : » situé après 12 signes. */
export function titreCourt(titre: string): string {
  const t = titre.trim().replace(/^#\d+\s*(?:\([^)]*\)\s*)?:\s*/, '');
  const i = t.slice(12).search(/—|;|\(|:(?=\s|$)/);
  return (i >= 0 ? t.slice(0, 12 + i) : t).trim();
}
