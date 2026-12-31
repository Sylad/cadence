// La base du cliquet (qualite-baseline.json) fusionnée clé par clé avec celle de main, après le rebase d'un lot de cadence run.
// Sans fusion, la porte rougit en « Qualité : mesure empire » : le lot a figé (--ecrire) un gain de main sur un fichier qu'il ne touche pas,
// main y a ajouté une ligne en gardant sa valeur, et git garde la ligne du lot au rebase (docs/specs/base-cliquet-integration/fiche.yaml).
// Choix : fusionner plutôt que re-mesurer — la base sort d'un calcul sur trois fichiers JSON et le diff du lot, qui couvre ces deux cas ; la mesure entière
// (ESLint, knip, jscpd : ~20 s) reste à la porte. Seules les longueurs des fichiers touchés sont mesurées (ESLint seul), pour dire leur hausse (L1330).
// Un fichier touché des deux côtés garde la valeur la plus basse : si la mesure la dépasse, la porte le dit.
// Lancé par cadence run avant chaque porte (run.regenerate de cadence.yaml) : node scripts/qualite-fusion.mjs --contre main. Recette : docs/qualite.md.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lotDeConfigQuiMonte } from './lot-de-config.mjs';
import {
  aSurveiller, attributionAuLot, BASELINE, cheminDeCle, estLongueur, ligne, lireBase, lireRef, mesurerLongueurs, retardSurBranche, serialiser,
} from './qualite.mjs';
import { signalDit } from './signal-porte.mjs';

/**
 * La base d'un lot (`lot`) fusionnée avec celle de main (`main`, la base au départ du lot : après un rebase, le sommet de main). Une clé mesure un fichier
 * (`outil|fichier|…`) : celle d'un fichier que le lot ne touche pas (`touche(chemin)` faux) prend la valeur de main, celle d'un fichier qu'il touche garde
 * la sienne sans dépasser celle de main ; une clé absente de main (fichier neuf, ou défaut neuf) reste celle du lot, jugée par la porte. Une clé à 0 est retirée.
 */
export function fusionnerBases(lot, main, touche) {
  const fusion = {};
  for (const cle of new Set([...Object.keys(lot), ...Object.keys(main)])) {
    let v = touche(cheminDeCle(cle)) ? lot[cle] ?? 0 : main[cle];
    if (cle in main) v = Math.min(v, main[cle]);
    if (v) fusion[cle] = v;
  }
  return fusion;
}

/**
 * Les longueurs que le lot a montées dans les fichiers du départ qu'il touche (un fichier neuf est jugé par la porte, qui connaît sa source), comme à la
 * porte (L1330) : ce que la base fusionnée (`fusion`) porte au-dessus de celle du départ, et la mesure au-dessus de `fusion` que la porte attribue au lot.
 * Sans mesure possible, c'est dit, avec ce que le lot a écrit dans sa base (`avant`).
 */
function longueursDuLot(racine, ref, { touches, avant, fusion }) {
  const duDepart = new Set([...touches].filter((f) => ref.existe(f)));
  const montees = (valeurs, base) => Object.keys(valeurs)
    .filter((c) => estLongueur(c) && valeurs[c] > (base[c] ?? 0) && duDepart.has(cheminDeCle(c)))
    .map((cle) => ({ cle, avant: base[cle] ?? 0, apres: valeurs[cle] }));
  try {
    const presents = [...duDepart].filter((f) => statSync(join(racine, f), { throwIfNoEntry: false })?.isFile());
    const ecrites = montees(fusion, ref.base);
    const mesurees = montees(mesurerLongueurs(racine, presents), fusion).map(attributionAuLot(racine, ref, ecrites)).filter((h) => !h.note);
    return aSurveiller([...ecrites, ...mesurees]);
  } catch (e) {
    // le message de `lancer` pour un outil tué promet un rejeu de la porte, que cette commande n'a pas : elle sort en 0
    const cause = e.signal ? `ESLint tué par un signal (${signalDit(e.signal)})` : e.message;
    return `\nLongueurs non mesurées ici, la porte les mesure : ${cause}${aSurveiller(montees(avant, ref.base))}`;
  }
}

/**
 * Réécrit la base de `racine` par fusionnerBases contre celle du départ (`ref`, voir lireRef) ; les fichiers touchés sont le diff net du lot depuis ce départ.
 * Un lot de config garde sa base, la mesure exacte de son sommet. Rend { code, texte } ; le fichier n'est réécrit que s'il change.
 */
export function fusionner(racine, ref) {
  if (!ref) return { code: 2, texte: 'usage : node scripts/qualite-fusion.mjs --contre <ref> (la base fusionnée est celle du point de départ du lot).' };
  const fichier = join(racine, BASELINE);
  if (!ref.base || !existsSync(fichier)) return { code: 0, texte: `${BASELINE} : rien à fusionner (absente ici ou dans ${ref.nom}).` };
  const config = lotDeConfigQuiMonte(ref, BASELINE);
  if (config) return { code: 0, texte: `${BASELINE} laissée telle quelle : lot de config ${config}, sa base est la mesure de son sommet.` };
  const touches = new Set(ref.touches());
  const avant = lireBase(racine);
  const fusion = fusionnerBases(avant, ref.base, (c) => touches.has(c));
  const reprises = [...new Set([...Object.keys(avant), ...Object.keys(fusion)])].sort().filter((k) => avant[k] !== fusion[k]);
  const texte = serialiser(fusion);
  if (readFileSync(fichier, 'utf8') !== texte) writeFileSync(fichier, texte);
  const detail = reprises.map((cle) => `\n${ligne({ cle, avant: avant[cle] ?? 0, apres: fusion[cle] ?? 0 })}`).join('');
  const signal = longueursDuLot(racine, ref, { touches, avant, fusion });
  return { code: 0, texte: `${BASELINE} fusionnée avec ${ref.nom} : ${reprises.length} clé(s) reprise(s) de sa base.${detail}${signal}` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [option, ref, ...reste] = process.argv.slice(2);
  if (option !== '--contre' || !ref || reste.length) { console.error(fusionner(process.cwd(), null).texte); process.exit(2); }
  try {
    const retard = retardSurBranche(process.cwd(), ref);
    if (retard) { console.error(retard.texte); process.exit(retard.code); }
    const { code, texte } = fusionner(process.cwd(), lireRef(process.cwd(), ref));
    (code ? console.error : console.log)(texte);
    process.exit(code);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}
