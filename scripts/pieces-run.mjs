// cadence run refuse au lancement une pièce que le hook de lecture obligatoire (v2/hooks/lecture-obligatoire.mjs) ne pourra jamais voir lue :
// chemin absent, dossier vide, motif glob qui ne désigne aucun fichier, fichier ou dossier illisible : un `--piece <dossier>/*`
// sur un dossier vide armerait le hook sur une lecture impossible, et le run resterait bloqué avant toute écriture.
// Le hook ne compte que le Read d'un chemin exact ; un dossier (récursif) ou un motif est donc développé ICI en sa liste
// de fichiers, seule transmise au hook (CADENCE_PIECES) et dite dans la ligne de lancement. Appelé par v2/src/run (aiguillage.ts), avant le worktree et
// avant --fond. Hors de v2/src : le noyau est à son budget de lignes (v2/budget.json).
// Un dossier développé écarte ses entrées cachées (.git…) et les binaires que Read ne lit pas (zip,
// webm…) ; le total des fichiers à lire est borné (BORNE_FICHIERS) ; un dossier listable dont les entrées sont inaccessibles (droit x manquant, chmod 600)
// et un motif qui passe par un dossier illisible sont refusés par un message qui dit quoi faire, au lieu d'une erreur brute ou de « aucun fichier ».
// L1235 : le texte à lire en entier (pièces, doc de cadence analyse et références ensemble) est borné à BORNE_OCTETS : au-delà, refusé de même, avec la part de chacune.
import { accessSync, closeSync, constants, existsSync, globSync, openSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, sep } from 'node:path';
// L1017 : les figures qu'une pièce cite sont à lire comme elle ; aiguillage.ts les prend ici, avec les pièces (budget de lignes de v2/src).
import { avecFigures } from './figures.mjs';
export { avecFigures };
import { consigneAnalyse, DOC_ANALYSE } from './commandes-du-brief.mjs';
/** L1235 : la doc de cadence analyse que le run joint d'office aux `pieces` (la demande ou le lot la cite sans donner sa commande exacte, L1276 ; elle existe, et n'est pas déjà une pièce donnée) ;
 * sinon undefined. La même règle que commandesNommees : le contrôle du lancement et l'aiguillage du worktree la comptent, à part des pièces données. */
export function docAnalyseJointe(repo, demande, lot, pieces) {
  const d = consigneAnalyse(repo, demande, lot, false).piece;
  return d && !pieces.includes(d) ? d : undefined;
}
const DOC_DITE = 'documentation de cadence analyse, jointe d\'office';

class Illisible extends Error {}
const QUOI_FAIRE = 'rétablir l\'accès (chmod, chown) ou retirer la pièce';
/** Au-delà, la session passerait son budget à lire : la pièce doit nommer les fichiers utiles. */
export const BORNE_FICHIERS = 50;
/** L1235 (#92) : octets de texte à lire en entier, toutes pièces et références ensemble (un gros fichier seul comme des morceaux) ; vécu : un index JSON
 * de 2 Mo accepté, run resté 28 min devant le hook de lecture. La borne est entre ce vécu et le plus gros texte lu avec succès : le moteur joint aux
 * corrections le patch du lot, lu par morceaux (offset/limit, ce que le hook accepte), et deux patchs de 746,6 et 610,3 Kio ont donné des corrections
 * conformes le 11-12 (revue r2 de L1235 : 512 Kio les refusait ; revue r1 : pas de borne par fichier, 256 Kio refusait un patch de 409 360 octets).
 * Le refus ne dit que ce vécu : sous la borne aussi la session compacte son contexte (CLAUDE_CODE_AUTO_COMPACT_WINDOW=160000 jetons), et finit ses lectures.
 * Images et PDF ne comptent pas (lus par image, par page). */
export const BORNE_OCTETS = 1024 * 1024;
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
 * et résolue (`resoudre` : chemin absolu de ce que la session lira) si elle diffère, puis si le total dépasse BORNE_FICHIERS ou BORNE_OCTETS.
 * `relire` : les pièces de `cadence run --relire` (le conseil du refus de taille est celui du relecteur, qui ne lit que ses pièces). */
export function piecesALire(pieces, resoudre, { relire = false } = {}) {
  const tous = [], parPiece = [], groupes = [];
  for (const p of pieces) {
    const c = resoudre(p), r = fichiersDePiece(c);
    if (r.raison) throw new Error(`cadence run : pièce refusée : ${p}${c !== p ? ` (${c})` : ''} : ${r.raison} ; le hook de lecture attendrait une lecture impossible, rien n'est lancé`);
    for (const f of r.fichiers) if (!tous.includes(f)) tous.push(f);
    parPiece.push(`${p} : ${r.fichiers.length}`);
    groupes.push({ nom: p, fichiers: r.fichiers, origine: 'piece' });
  }
  borner(tous.length, parPiece);
  bornerOctets(groupes, { relire });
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
export const court = (n) => taille(n).replace(/ \(.*/, '');
/** Lève si les octets de texte des `groupes` (`{ nom, fichiers, origine, mot? }`, chemins absolus ; origine : 'piece' (--piece), 'analyse' (doc de cadence
 * analyse jointe d'office) ou 'reference' (document de references.run, ajouté par `mot`)) dépassent BORNE_OCTETS.
 * Un même fichier réel (lien, dossier et motif qui se recouvrent, pièce répétée) ne compte qu'une fois, dans le premier groupe qui le donne, comme le hook
 * le compte lu : la part de chaque groupe dite dans le refus s'additionne au total. `depot` (cadence run) : un fichier de référence sous ce dépôt ne se
 * confond pas avec une pièce donnée, voir octetsNeufs. Le conseil dépend d'où vient le texte, et de qui le lit (`relire` : le relecteur de --relire). */
function bornerOctets(groupes, { relire = false, depot } = {}) {
  const vus = new Set(), sous = depot ? reelOuTel(depot) : undefined;
  const parts = groupes.map((g) => ({ ...g, n: octetsNeufs(g.fichiers, vus, g.origine === 'reference' ? sous : undefined) })).filter((g) => g.n > 0);
  const total = parts.reduce((s, g) => s + g.n, 0);
  if (total <= BORNE_OCTETS) return;
  // une référence du dépôt qui est aussi une pièce donnée : le refus dit pourquoi elle compte deux fois
  const donnes = new Set(groupes.filter((g) => g.origine !== 'reference').flatMap((g) => g.fichiers.map(reelOuTel)));
  const enPlus = (g) => (g.origine === 'reference' && sous && g.fichiers.some((f) => donnes.has(reelOuTel(f))) ? ' ; la session le lit dans son worktree, en plus de la pièce donnée' : '');
  const dit = (g) => `${g.nom} : ${court(g.n)}${g.origine === 'analyse' ? ` (${DOC_DITE})` : g.origine === 'reference' ? ` (references.run, mot « ${g.mot} »${enPlus(g)})` : ''}`;
  throw new Error(`cadence run : ${taille(total)} de texte à lire en entier, plus que la borne de ${BORNE_OCTETS / 1024 / 1024} Mio (${parts.map(dit).join(', ')}) ; vécu au-delà : `
    + `un index de 2 Mo, run resté 28 min sur ses lectures obligatoires ; ${conseils(parts, relire).join(' ; ')} ; rien n'est lancé`);
}
/** Octets de texte des `fichiers` dont le fichier réel n'est pas encore dans `vus` (ajoutés à `vus`). `copies` (dépôt du run, chemin réel) : un fichier
 * de référence sous ce dépôt est lu dans le worktree du run, une copie distincte du fichier de l'arbre principal donné en pièce : la session lit les deux,
 * il compte donc à part d'une pièce, au lancement (arbre principal) comme dans le worktree ; hors du dépôt (base de connaissance), c'est le même fichier. */
function octetsNeufs(fichiers, vus, copies) {
  let n = 0;
  for (const f of fichiers) {
    const r = reelOuTel(f), cle = copies && (r === copies || r.startsWith(copies + sep)) ? `copie du worktree : ${r}` : r;
    if (vus.has(cle) || !texte(f)) continue;
    vus.add(cle); n += octets(f);
  }
  return n;
}
/** Ce qui s'applique à chaque origine du texte : une pièce (--piece ; `relire` : le relecteur n'a que Read sur ses pièces), la doc de cadence analyse, un document de references.run (son mot). */
function conseils(parts, relire) {
  const de = (o) => parts.filter((g) => g.origine === o), refs = de('reference');
  const mots = [...new Set(refs.map((g) => `« ${g.mot ?? g.nom} »`))].join(', ');
  const piece = 'pour une pièce : passer un extrait (la partie utile dans un fichier à part)' + (relire
    ? ' ; le relecteur ne lit que ses pièces : un fichier nommé dans la demande sans --piece ne lui est pas lisible'
    : ', ou, s\'il est commité dans le dépôt, le nommer dans la demande sans --piece (la session l\'a dans son worktree et y cherchera ce qu\'il lui faut, Grep, jq)');
  return [
    ...(de('piece').length ? [piece] : []),
    ...(de('analyse').length ? ['pour la documentation de cadence analyse (jointe parce que la demande ou le lot cite la commande) : alléger le reste, ou ne pas citer « cadence analyse », ou en donner la commande exacte (par exemple `cadence analyse --init`), qui ne la joint pas'] : []),
    ...(mots ? [`pour un document de references.run : le retirer de la clé (cadence.yaml) ou ne pas citer son mot (${mots}) dans ${refs[0].dans}`] : []),
  ];
}

/** Lève si `n` fichiers à lire dépassent BORNE_FICHIERS ; `parPiece` : « pièce : compte », dit dans le refus. */
function borner(n, parPiece) {
  if (n > BORNE_FICHIERS) {
    throw new Error(`cadence run : ${n} fichiers à lire, plus que la borne de ${BORNE_FICHIERS} (${parPiece.join(', ')}) ; nommer les fichiers utiles, un sous-dossier ou un motif plus étroit, rien n'est lancé`);
  }
}

/** L1068 : fichiers des documents de references.run (`vus` : { mot, docs } des règles dont le mot est trouvé ; `dans` : où, dit au refus de taille) ajoutés à `pieces`
 * (fichiers déjà développés) sans doublon, dans l'ordre des règles.
 * Un document absent, un dossier vide ou sans fichier lisible par Read comptent comme absents ; un document fichier est gardé tel que nommé, un dossier
 * devient ses fichiers (chemins absolus, mêmes règles qu'une --piece) ; un document illisible (droits) est refusé, et le total borné comme pour --piece.
 * L1235 : `jointe`, la doc de cadence analyse jointe d'office (docAnalyseJointe), lue après les pièces et dite à part d'elles dans les refus ; `depot`,
 * le dépôt d'un cadence run (arbre principal au lancement, worktree ensuite) : ses documents ne se confondent pas avec les pièces données (bornerOctets).
 * Rend `parDoc` (document présent → ses fichiers) et `tous` (pièces, doc jointe, puis fichiers des documents). */
export function referencesALire(pieces, vus, resoudre, { jointe, depot, dans = 'la demande' } = {}) {
  const tous = [...pieces, ...(jointe ? [jointe] : [])], parDoc = new Map();
  const parPiece = [...(pieces.length ? [`pièces données : ${pieces.length}`] : []), ...(jointe ? [`${jointe} : 1 (${DOC_DITE})`] : [])];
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
  const donnees = pieces.length ? [{ nom: 'pièces données', fichiers: absolus(pieces), origine: 'piece' }] : [];
  const doc = jointe ? [{ nom: jointe, fichiers: [jointe], origine: 'analyse' }] : [];
  bornerOctets([...donnees, ...doc, ...[...parDoc].map(([x, f]) => ({ nom: x, fichiers: absolus(f), mot: mots.get(x), dans, origine: 'reference' }))], { depot });
  return { parDoc, tous };
}

/** L1235 : ce qu'un aiguillage donne à lire. `run` ({ lot }) : l'aiguillage d'un cadence run joint la doc de cadence analyse et compte dans son dépôt `repo` ;
 * sans lui (banc), les pièces et les références seules. Rend aussi `donnees`, ce qui est donné d'office à lire, dit pour la raison du mode :
 * les pièces données, puis la doc jointe — à part, elle n'est pas une pièce donnée. */
export function aLireDuRun({ repo, demande, pieces, run, dans }, vus, resoudre) {
  const jointe = run ? docAnalyseJointe(run.principal ?? repo, demande, run.lot, pieces) : undefined; // le plan de l'arbre principal, comme les mots
  const donnees = [...(pieces.length ? [`pièces données : ${pieces.join(', ')}`] : []), ...(jointe ? [`documentation de cadence analyse jointe : ${jointe}`] : [])];
  return { ...referencesALire(pieces, vus, resoudre, run ? { jointe, depot: repo, dans } : {}), donnees };
}
/** Fichiers du document `x` (résolu en `c`) : un fichier tel que nommé, un dossier ou un motif ses fichiers ; undefined s'il compte comme absent ; lève s'il est illisible. */
function fichiersDeReference(x, c) {
  const r = fichiersDePiece(c);
  if (r.raison?.startsWith('illisible')) throw new Error(`cadence run : référence refusée : ${x}${c !== x ? ` (${c})` : ''} (references.run de cadence.yaml) : ${r.raison} ; le hook de lecture attendrait une lecture impossible, rien n'est lancé`);
  if (!r.fichiers) return undefined;
  return r.fichiers.length === 1 && r.fichiers[0] === c ? [x] : r.fichiers;
}

/** L1276 : ce qu'un mot de references.run présent dans la demande (consigne commune du lead) n'a pas joint, à dire au lancement avec le geste qui le
 * joint : « mot » → --piece <document>. `cites` : { mot, docs } des règles dont le mot est dans la demande ; `resoudre` : le chemin d'une --piece, dans
 * l'arbre principal. Un document absent, illisible, déjà donné en pièce ou joint par un mot du lot (`joints`) n'est pas dit. */
function nonJointes(cites, { pieces, joints, resoudre }) {
  const dits = new Set();
  return cites.flatMap(({ mot, docs }) => {
    const restent = docs.filter((x) => {
      const f = joints.has(x) || dits.has(x) ? undefined : fichiersDePiece(resoudre(x)).fichiers;
      return f && !f.every((y) => pieces.includes(y));
    });
    restent.forEach((x) => dits.add(x));
    return restent.length ? [`« ${mot} » → ${restent.map((x) => `--piece ${/^[\w./~@%+:,-]+$/.test(x) ? x : `'${x.replaceAll("'", "'\\''")}'`}`).join(' ')}`] : [];
  });
}

/** Ce que la ligne de lancement ajoute à la raison du mode. `duLot` : le titre et les notes du lot lus par le run dans l'arbre principal (undefined :
 * introuvable au plan, la demande est lue à leur place). Puis les mots de la seule demande (`cites`) et le geste qui joint leur document, résolu dans
 * l'arbre principal (`run.principal`, sinon `repo`). Rien sans lot, ni sans règle references.run (`regles`, leur nombre). */
export function notesDesMots({ repo, run, regles, duLot, cites, chemin, ...o }) {
  if (!run?.lot || !regles) return [];
  const { lot, principal = repo } = run;
  if (duLot === undefined) return [`lot ${lot} introuvable au plan : mots de references.run cherchés dans la demande`];
  const e = nonJointes(cites, { ...o, resoudre: (x) => chemin(principal, x) });
  return e.length ? [`mot de la demande absent du lot, document non joint (pour le joindre, relancer avec) : ${e.join(', ')}`] : [];
}

/** L1276 : la taille en octets de chaque pièce à lire (chemins absolus), notée dans l'état au lancement : `cadence inspect` la dit après le retrait du
 * worktree. Un fichier disparu n'a pas de taille (null), jamais 0. Les figures qu'une pièce cite et que le hook de lecture exige (avecFigures) y ont
 * leur taille, à la suite de leur pièce : `pieces` reste la liste donnée, le hook et le brief y ajoutent eux-mêmes les figures. */
const octetsDesPieces = (fichiers) => Object.fromEntries(fichiers.map((f) => [f, statSync(f, { throwIfNoEntry: false })?.size ?? null]));
/** Ce qu'un run a à lire, tel que son état le garde. `doc_analyse` (L1389) : la pièce qui est la doc de cadence analyse, dans la copie de cadence du
 * lancement ; la reprise la reconnaît à ce champ quand cette copie a disparu (relierDocAnalyse, reponse-revue.mjs). */
export const lecture = (mode, pieces) => ({ mode, pieces, pieces_octets: octetsDesPieces(avecFigures(pieces)),
  ...(pieces.includes(DOC_ANALYSE) ? { doc_analyse: DOC_ANALYSE } : {}) });
