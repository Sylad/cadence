// La base du cliquet (qualite-baseline.json) fusionnée clé par clé avec celle de main, après le rebase d'un lot de cadence run.
// Sans fusion, la porte rougit en « Qualité : mesure empire » : le lot a figé (--ecrire) un gain de main sur un fichier qu'il ne touche pas,
// main y a ajouté une ligne en gardant sa valeur, et git garde la ligne du lot au rebase (docs/specs/base-cliquet-integration/fiche.yaml).
// Choix : fusionner plutôt que re-mesurer — aucune mesure (ESLint, knip, jscpd : ~20 s) en plus de celle de la porte, un calcul sur trois fichiers JSON
// et le diff du lot, qui couvre ces deux cas. Un fichier touché des deux côtés garde la valeur la plus basse : si la mesure la dépasse, la porte le dit.
// Lancé par cadence run avant chaque porte (run.regenerate de cadence.yaml) : node scripts/qualite-fusion.mjs --contre main. Recette : docs/qualite.md.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lotDeConfigQuiMonte } from './lot-de-config.mjs';
import { aSurveiller, BASELINE, estLongueur, ligne, lireBase, lireRef, retardSurBranche, serialiser } from './qualite.mjs';

/**
 * La base d'un lot (`lot`) fusionnée avec celle de main (`main`, la base au départ du lot : après un rebase, le sommet de main). Une clé mesure un fichier
 * (`outil|fichier|…`) : celle d'un fichier que le lot ne touche pas (`touche(chemin)` faux) prend la valeur de main, celle d'un fichier qu'il touche garde
 * la sienne sans dépasser celle de main ; une clé absente de main (fichier neuf, ou défaut neuf) reste celle du lot, jugée par la porte. Une clé à 0 est retirée.
 */
export function fusionnerBases(lot, main, touche) {
  const fusion = {};
  for (const cle of new Set([...Object.keys(lot), ...Object.keys(main)])) {
    let v = touche(cle.split('|')[1]) ? lot[cle] ?? 0 : main[cle];
    if (cle in main) v = Math.min(v, main[cle]);
    if (v) fusion[cle] = v;
  }
  return fusion;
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
  // L1308 : une longueur que le lot a montée dans la base d'un fichier du départ se dit ; un fichier neuf est jugé par la porte, qui connaît sa source
  const montees = Object.keys(avant).filter((c) => estLongueur(c) && avant[c] > (ref.base[c] ?? 0) && touches.has(c.split('|')[1]) && ref.existe(c.split('|')[1]));
  const signal = aSurveiller(montees.map((cle) => ({ cle, avant: ref.base[cle] ?? 0, apres: avant[cle] })));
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
