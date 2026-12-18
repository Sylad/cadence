// cadence run refuse au lancement une pièce que le hook de lecture obligatoire (v2/hooks/lecture-obligatoire.mjs) ne pourra jamais voir lue :
// chemin absent, dossier vide, motif glob qui ne désigne aucun fichier, fichier ou dossier illisible : un `--piece <dossier>/*`
// sur un dossier vide armerait le hook sur une lecture impossible, et le run resterait bloqué avant toute écriture.
// Le hook ne compte que le Read d'un chemin exact ; un dossier (récursif) ou un motif est donc développé ICI en sa liste
// de fichiers, seule transmise au hook (CADENCE_PIECES) et dite dans la ligne de lancement. Appelé par v2/src/run (aiguillage.ts), avant le worktree et
// avant --fond. Hors de v2/src : le noyau est à son budget de lignes (v2/budget.json).
// Un dossier développé écarte ses entrées cachées (.git…) et les binaires que Read ne lit pas (zip,
// webm…) ; le total des fichiers à lire est borné (BORNE_FICHIERS) ; un dossier listable dont les entrées sont inaccessibles (droit x manquant, chmod 600)
// et un motif qui passe par un dossier illisible sont refusés par un message qui dit quoi faire, au lieu d'une erreur brute ou de « aucun fichier ».
// L1235 : le texte à lire en entier (pièces et références ensemble) est borné à BORNE_OCTETS : au-delà, refusé de même, avec la part de chacune.
import { accessSync, closeSync, constants, existsSync, globSync, openSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
// L1017 : les figures qu'une pièce cite sont à lire comme elle ; aiguillage.ts les prend ici, avec les pièces (budget de lignes de v2/src).
export { avecFigures } from './figures.mjs';
import { commandesNommees } from './commandes-du-brief.mjs';
/** L1235 : `pieces` et la doc de cadence analyse que le run joindra si la demande ou le lot la cite (le contrôle du lancement la compte). */
export const avecDocAnalyse = (repo, demande, lot, pieces) => commandesNommees(repo, {}, demande, lot, pieces).pieces;

class Illisible extends Error {}
const QUOI_FAIRE = 'rétablir l\'accès (chmod, chown) ou retirer la pièce';
/** Au-delà, la session passerait son budget à lire : la pièce doit nommer les fichiers utiles. */
export const BORNE_FICHIERS = 50;
/** L1235 (#92) : octets de texte à lire en entier, toutes pièces et références ensemble (un gros fichier seul comme des morceaux) ; vécu : un index JSON
 * de 2 Mo accepté, run resté 28 min devant le hook de lecture. Au-delà, le compactage de la session (CLAUDE_CODE_AUTO_COMPACT_WINDOW=160000 jetons) tombe
 * avant la fin des lectures obligatoires. Pas de borne par fichier : le hook accepte un texte long lu par morceaux (offset/limit), et le moteur joint
 * des patchs de 400 Kio lus ainsi (revue L1235 : B26.6, 409 360 octets, deux runs intégrés le 18-12). Images et PDF ne comptent pas (lus par image, par page). */
export const BORNE_OCTETS = 512 * 1024;
/** Lus par Read bien que binaires (images, PDF). */
const BINAIRES_LUS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf']);
/** Binaires que Read ne lit pas, reconnus à l'extension ; les autres le sont à un octet nul dans leurs 8 premiers Kio. */
const BINAIRES = new Set(['.zip', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar', '.tar', '.jar', '.webm', '.mp4', '.mov', '.mkv', '.avi', '.mp3', '.wav',
  '.ogg', '.flac', '.m4a', '.woff', '.woff2', '.ttf', '.otf', '.ico', '.exe', '.dll', '.so', '.dylib', '.wasm', '.class', '.o', '.a', '.bin', '.sqlite', '.db']);

/** Lève Illisible sur un accès refusé (EACCES, EPERM) ; laisse passer les autres erreurs. */
function acces(f, lire, quoi = `${f} : %s) ; ${QUOI_FAIRE}`) {
  try { return lire(); } catch (e) {
    if (e?.code === 'EACCES' || e?.code === 'EPERM') throw new Illisible(`illisible (${quoi.replace('%s', e.code)}`);
    throw e;
  }
}

/** Vrai si Read ne sait pas lire `f` (binaire hors images et PDF) ; lit ses premiers octets, donc lève Illisible s'il est illisible. */
function binaireNonLu(f) {
  const ext = extname(f).toLowerCase();
  if (BINAIRES_LUS.has(ext)) return false;
  if (BINAIRES.has(ext)) return true;
  const fd = acces(f, () => openSync(f, 'r'));
  try { const b = Buffer.alloc(8192); return b.subarray(0, readSync(fd, b, 0, b.length, 0)).includes(0); } finally { closeSync(fd); }
}

/** Ajoute à `r.fichiers` les fichiers sous `c` (fichier : lui-même ; dossier : ses fichiers, sous-dossiers compris, triés, sans entrée cachée ni binaire
 * non lu par Read, comptées dans `r.ecartes`), chacun lisible ; `vus` : dossiers déjà parcourus (liens en boucle) ; `dossier` : celui qui liste `c`. */
function fichiersSous(c, r, vus = new Set(), dossier) {
  const s = dossier
    ? acces(c, () => statSync(c, { throwIfNoEntry: false }), `${dossier} : listable mais ses entrées sont inaccessibles, %s) ; chmod u+x ${dossier} ou retirer la pièce`)
    : statSync(c, { throwIfNoEntry: false });
  if (!s) return;
  if (!s.isDirectory()) {
    if (vus.has(c)) return; // un fichier trouvé par le motif et sous un dossier qu'il trouve aussi (d/**) n'est compté qu'une fois
    vus.add(c);
    acces(c, () => accessSync(c, constants.R_OK));
    if (dossier && binaireNonLu(c)) r.ecartes++; else r.fichiers.push(c);
    return;
  }
  if (vus.has(`${s.dev}:${s.ino}`)) return;
  vus.add(`${s.dev}:${s.ino}`);
  for (const e of acces(c, () => readdirSync(c)).sort()) {
    if (e.startsWith('.')) r.ecartes++; else fichiersSous(join(c, e), r, vus, c);
  }
}

/** Lève Illisible si `d` est un dossier que le motif ne peut lister ou traverser (droits r et x). */
function dossierLisible(d) {
  const quoi = `${d} : %s) ; le motif ne peut rien y trouver : chmod u+rx ${d} ou retirer la pièce`;
  if (acces(d, () => statSync(d, { throwIfNoEntry: false }), quoi)?.isDirectory()) acces(d, () => accessSync(d, constants.R_OK | constants.X_OK), quoi);
}

/** Partie fixe d'un motif : ses segments avant le premier qui contient un joker. */
function prefixeFixe(motif) {
  const s = motif.split('/'), i = s.findIndex((x) => /[*?[]/.test(x));
  return s.slice(0, i).join('/') || '/';
}

/** Ajoute à `r` les fichiers du motif `c` : ce qu'il trouve est filtré comme le contenu d'un dossier ; lève Illisible sur un dossier qu'il ne peut lister. */
function fichiersDuMotif(c, r) {
  // Un dossier que le motif traverse (lot/**/*.md) mais ne peut lister est dit, comme pour lot/**, au lieu d'être omis en silence par globSync
  if (/[*?[]/.test(dirname(c))) for (const d of globSync(dirname(c)).sort()) dossierLisible(d);
  const x = globSync(c).sort(), vus = new Set();
  // `vus` partagé : d/** rend aussi les dossiers, qui ne sont pas développés une 2e fois
  for (const m of x) fichiersSous(m, r, vus, dirname(m));
  if (!x.length && existsSync(prefixeFixe(c))) dossierLisible(prefixeFixe(c));
}

/** Fichiers à lire pour la pièce de chemin absolu `c`, ou la raison du refus. Un motif (sans fichier de ce nom) : ses fichiers et ceux de ses dossiers. */
export function fichiersDePiece(c) {
  const r = { fichiers: [], ecartes: 0 };
  const rien = (quoi) => r.ecartes ? `aucun fichier lisible par Read (${r.ecartes} écarté(s) : fichiers cachés ou binaires)` : quoi;
  try {
    if (/[*?[]/.test(c) && !existsSync(c)) {
      fichiersDuMotif(c, r);
      return r.fichiers.length ? { fichiers: r.fichiers } : { raison: rien('le motif ne désigne aucun fichier') };
    }
    if (!statSync(c, { throwIfNoEntry: false })) return { raison: 'chemin introuvable' };
    fichiersSous(c, r);
    return r.fichiers.length ? { fichiers: r.fichiers } : { raison: rien('dossier vide') };
  } catch (e) {
    if (e instanceof Illisible) return { raison: e.message };
    throw e;
  }
}

/** Liste des fichiers que la session doit lire (sans doublon, dans l'ordre des pièces) ; lève sur la première pièce refusée, nommée telle que donnée,
 * et résolue (`resoudre` : chemin absolu de ce que la session lira) si elle diffère, puis si le total dépasse BORNE_FICHIERS ou BORNE_OCTETS. */
export function piecesALire(pieces, resoudre) {
  const tous = [], parPiece = [], groupes = [];
  for (const p of pieces) {
    const c = resoudre(p), r = fichiersDePiece(c);
    if (r.raison) throw new Error(`cadence run : pièce refusée : ${p}${c !== p ? ` (${c})` : ''} : ${r.raison} ; le hook de lecture attendrait une lecture impossible, rien n'est lancé`);
    for (const f of r.fichiers) if (!tous.includes(f)) tous.push(f);
    parPiece.push(`${p} : ${r.fichiers.length}`);
    groupes.push({ nom: p, fichiers: r.fichiers, piece: true });
  }
  borner(tous.length, parPiece);
  bornerOctets(groupes);
  return tous;
}

/** Fichier texte (ni image ni PDF) : ceux dont la taille compte (Read lit une image d'un coup, un PDF par pages). */
const texte = (f) => !BINAIRES_LUS.has(extname(f).toLowerCase()) && !/\.bmp$/i.test(f);
/** Octets de `f` ; 0 s'il n'existe plus (la borne juge ce qui sera lu, le refus d'un absent est ailleurs). */
const octets = (f) => statSync(f, { throwIfNoEntry: false })?.size ?? 0;
const reelOuTel = (f) => { try { return realpathSync(f); } catch { return f; } };
/** « 2,0 Mio (2097152 octets) » : l'unité lisible et le compte exact, pour qu'un total juste au-dessus de la borne ne s'affiche pas égal à elle. */
export function taille(n) {
  const v = n >= 1024 * 1024 ? [n / 1024 / 1024, 'Mio'] : [n / 1024, 'Kio'];
  return `${v[0].toFixed(1).replace('.', ',')} ${v[1]} (${n} octets)`;
}
const court = (n) => taille(n).replace(/ \(.*/, '');
/** Lève si les octets de texte des `groupes` (pièces, documents de references.run : `{ nom, fichiers, piece?, mot? }`, chemins absolus) dépassent BORNE_OCTETS.
 * Un même fichier réel (lien, dossier et motif qui se recouvrent, pièce répétée) ne compte qu'une fois, dans le premier groupe qui le donne, comme le hook
 * le compte lu : la part de chaque groupe dite dans le refus s'additionne au total. Le conseil dépend d'où vient le texte (--piece ou references.run). */
function bornerOctets(groupes) {
  const vus = new Set(), parts = groupes.map((g) => ({ ...g, n: octetsNeufs(g.fichiers, vus) })).filter((g) => g.n > 0);
  const total = parts.reduce((s, g) => s + g.n, 0);
  if (total <= BORNE_OCTETS) return;
  const dit = (g) => `${g.nom} : ${court(g.n)}${g.mot ? ` (references.run, mot « ${g.mot} »)` : ''}`;
  throw new Error(`cadence run : ${taille(total)} de texte à lire en entier, plus que la borne de ${BORNE_OCTETS / 1024} Kio (${parts.map(dit).join(', ')}) ; au-delà, la session `
    + `compacte son contexte avant d'avoir fini les lectures obligatoires ; ${conseils(parts).join(' ; ')} ; rien n'est lancé`);
}
/** Octets de texte des `fichiers` dont le fichier réel n'est pas encore dans `vus` (ajoutés à `vus`). */
function octetsNeufs(fichiers, vus) {
  let n = 0;
  for (const f of fichiers) {
    const r = reelOuTel(f);
    if (vus.has(r) || !texte(f)) continue;
    vus.add(r); n += octets(f);
  }
  return n;
}
/** Ce qui s'applique à chaque origine du texte : une pièce (--piece), un document de references.run (son mot). */
function conseils(parts) {
  const refs = parts.filter((g) => !g.piece), mots = [...new Set(refs.map((g) => `« ${g.mot ?? g.nom} »`))].join(', ');
  return [
    ...(parts.some((g) => g.piece) ? ['pour une pièce : passer un extrait (la partie utile dans un fichier à part), ou nommer le fichier dans la demande sans --piece '
      + '(la session y cherchera ce qu\'il lui faut, Grep, jq)'] : []),
    ...(refs.length ? [`pour un document de references.run : le retirer de la clé (cadence.yaml) ou ne pas citer son mot (${mots}) dans la demande`] : []),
  ];
}

/** Lève si `n` fichiers à lire dépassent BORNE_FICHIERS ; `parPiece` : « pièce : compte », dit dans le refus. */
function borner(n, parPiece) {
  if (n > BORNE_FICHIERS) {
    throw new Error(`cadence run : ${n} fichiers à lire, plus que la borne de ${BORNE_FICHIERS} (${parPiece.join(', ')}) ; nommer les fichiers utiles, un sous-dossier ou un motif plus étroit, rien n'est lancé`);
  }
}

/** L1068 : fichiers des documents de references.run (`vus` : { mot, docs } des règles dont le mot est dans la demande) ajoutés à `pieces`
 * (fichiers déjà développés) sans doublon, dans l'ordre des règles.
 * Un document absent, un dossier vide ou sans fichier lisible par Read comptent comme absents ; un document fichier est gardé tel que nommé, un dossier
 * devient ses fichiers (chemins absolus, mêmes règles qu'une --piece) ; un document illisible (droits) est refusé, et le total borné comme pour --piece.
 * Rend `parDoc` (document présent → ses fichiers) et `tous` (pièces puis fichiers des documents). */
export function referencesALire(pieces, vus, resoudre) {
  const tous = [...pieces], parPiece = pieces.length ? [`pièces données : ${pieces.length}`] : [], parDoc = new Map();
  const mots = new Map(vus.flatMap((v) => v.docs.map((x) => [x, v.mot])).reverse()); // L1235 : le mot (le premier) qui a ajouté le document, dit au refus de taille
  for (const x of new Set(vus.flatMap((v) => v.docs))) {
    const f = fichiersDeReference(x, resoudre(x));
    if (!f) continue;
    parDoc.set(x, f);
    for (const y of f) if (!tous.includes(y)) tous.push(y);
    parPiece.push(`${x} : ${f.length}`);
  }
  borner(tous.length, parPiece);
  const absolus = (l) => l.map((y) => resoudre(y));
  const donnees = pieces.length ? [{ nom: 'pièces données', fichiers: absolus(pieces), piece: true }] : [];
  bornerOctets([...donnees, ...[...parDoc].map(([x, f]) => ({ nom: x, fichiers: absolus(f), mot: mots.get(x) }))]);
  return { parDoc, tous };
}

/** Fichiers du document `x` (résolu en `c`) : un fichier tel que nommé, un dossier ou un motif ses fichiers ; undefined s'il compte comme absent ; lève s'il est illisible. */
function fichiersDeReference(x, c) {
  const r = fichiersDePiece(c);
  if (r.raison?.startsWith('illisible')) throw new Error(`cadence run : référence refusée : ${x}${c !== x ? ` (${c})` : ''} (references.run de cadence.yaml) : ${r.raison} ; le hook de lecture attendrait une lecture impossible, rien n'est lancé`);
  if (!r.fichiers) return undefined;
  return r.fichiers.length === 1 && r.fichiers[0] === c ? [x] : r.fichiers;
}
