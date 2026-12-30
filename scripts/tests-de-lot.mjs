// L1294 (D-131) : la suite de cadence avait 616 fichiers de test sur 861 au nom du lot qui les a créés, plus de lignes de test que deux fois son code.
// `cadence analyse --contre <ref>` et la porte de ce dépôt (scripts/qualite.mjs --contre) signalent un NOUVEAU fichier de test dont le nom porte l'id
// d'un lot du plan : ses cas vont dans le fichier de test du module touché. Un signalement, jamais un refus : la porte reste verte, et cadence run
// reprend la ligne au journal et au détail du run (A_RELIRE de scripts/analyse.mjs).
// Les ids viennent du champ `id` du plan natif de l'arbre, jamais d'une forme devinée : sans plan natif, aucun id n'est connu et rien n'est dit.
// JavaScript sans dépendance, comme scripts/analyse.mjs.
import { basename } from 'node:path';
import { idsDuPlan } from './lot-de-config.mjs';

/** Le début de chaque ligne ; scripts/analyse.mjs la garde parmi celles qu'une porte verte donne à relire. */
export const LIGNE_TEST_DE_LOT = 'analyse : fichier de test au nom d\'un lot : ';

// Par le nom seul : une aide rangée sous test/ (test/l12-depot.ts) n'est pas un fichier de test. JS et TS, Python, Go, Java, Kotlin, C#.
const NOMS_DE_TEST = [/\.(test|spec)\.[cm]?[jt]sx?$/, /^test_.*\.py$/, /_test\.(py|go)$/, /(Test|Tests|IT)\.(java|kt|cs)$/];
const estFichierDeTest = (f) => NOMS_DE_TEST.some((r) => r.test(basename(f)));

const echappe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const minuscule = (c) => c !== undefined && /\p{Ll}/u.test(c);
const chiffre = (c) => c !== undefined && /\d/.test(c);
const motOuChiffre = (c) => c !== undefined && /[\p{L}\d]/u.test(c);

/**
 * Vrai si `nom` porte l'id comme un mot entier, sans tenir compte de la casse : `porte-l12.test.ts`, `probe-L12-bords`, `test_l12.py`,
 * `PorteL12Test.java`. `l12` n'est ni dans `l123`, ni dans `html12`, ni dans `l12n`.
 */
function porteId(nom, id) {
  for (const m of nom.matchAll(new RegExp(echappe(id), 'giu'))) {
    const avant = nom[m.index - 1], apres = nom[m.index + m[0].length];
    const debut = !motOuChiffre(avant) || ((minuscule(avant) || chiffre(avant)) && /^\p{Lu}/u.test(m[0]));
    if (debut && !chiffre(apres) && !minuscule(apres)) return true;
  }
  return false;
}

/** `{ fichier, lot }` pour chaque fichier de test de `fichiers` dont le nom porte un id de `ids`, dans l'ordre des fichiers. */
export const testsDeLot = (fichiers, ids) => fichiers.filter(estFichierDeTest)
  .flatMap((fichier) => { const lot = ids.find((id) => porteId(basename(fichier), id)); return lot ? [{ fichier, lot }] : []; });

/**
 * Les lignes à dire pour l'arbre `racine` contre le départ `ref` (lireRef de scripts/qualite.mjs) : les fichiers touchés, présents dans l'arbre et
 * absents du départ. Un fichier qui existait déjà au départ n'est jamais signalé, même modifié.
 */
function lignesTestsDeLot(racine, ref) {
  const ids = idsDuPlan(racine);
  if (!ids.length) return [];
  return testsDeLot(ref.touches().sort(), ids).filter(({ fichier }) => !ref.existe(fichier))
    .map(({ fichier, lot }) => `${LIGNE_TEST_DE_LOT}${fichier} (${lot}) : ranger ses cas dans le fichier de test du module touché, ou le nommer d'après ce module`);
}

/** Dit ces lignes par `out` quand la vérification entière (`mode` « verifier », jamais une écriture de base ; sans `outil` choisi) se fait contre un départ. */
export function direTestsDeLot(out, racine, { mode, outil }, ref) {
  if (ref && mode === 'verifier' && !outil) lignesTestsDeLot(racine, ref).forEach((l) => out(l));
}
