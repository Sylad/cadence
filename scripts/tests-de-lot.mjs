// L1294 (D-131) : la suite de cadence avait 616 fichiers de test sur 861 au nom du lot qui les a créés, plus de lignes de test que deux fois son code.
// `cadence analyse --contre <ref>` et la porte de ce dépôt (scripts/qualite.mjs --contre) signalent un NOUVEAU fichier de test dont le nom porte l'id
// d'un lot du plan : ses cas vont dans le fichier de test du module touché. Un signalement, jamais un refus : la porte reste verte, et cadence run
// reprend la ligne au journal et au détail du run (A_RELIRE de scripts/analyse.mjs).
// Les ids viennent du champ `id` du plan natif, jamais d'une forme devinée : sans plan natif, aucun id n'est connu et rien n'est dit.
// Revue du 30-12 : ce plan est lu en YAML, là où raf le lit (`plan:` ou `plan.path` de cadence.yaml, sinon .cadence/raf.yaml), et non par un motif de
// ligne ; il est lu dans l'arbre jugé ET dans l'arbre principal du dépôt, où `raf add` écrit sans commiter (le worktree d'un run part de HEAD).
// Un plan ou un cadence.yaml qui ne se lit pas est dit (LIGNE_TESTS_DE_LOT_INCONNUS) : « inconnu » n'est pas « rien à signaler ».
// JavaScript sans dépendance de src/, comme scripts/nouveautes-du-run.mjs : scripts/analyse.mjs et v2 l'importent.
import { existsSync, readFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { FORMAT_KEYS } from './plan-lecture-seule.mjs';
import { depotPrincipal } from './runs-du-lot.mjs';

/** Le début de chaque ligne ; scripts/analyse.mjs la garde parmi celles qu'une porte verte donne à relire. */
export const LIGNE_TEST_DE_LOT = 'analyse : fichier de test au nom d\'un lot : ';
/** Le début de la ligne qui dit que les ids n'ont pas pu être lus ; gardée de même. */
export const LIGNE_TESTS_DE_LOT_INCONNUS = 'analyse : fichiers de test au nom d\'un lot non vérifiés : ';

const estObjet = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const lireYaml = (fichier) => parse(readFileSync(fichier, 'utf8'));
const premiereLigne = (e) => String(e?.message ?? e).split('\n')[0];

/**
 * Le plan natif de l'arbre `racine`, là où `planLoader` (src/plan/plan-config.ts) le charge : `{ ids }`, le champ `id` de chaque lot dans l'ordre du
 * plan (aucun sans plan natif : pas de plan, plan tenu par un autre outil, plan resté à l'ancien docs/plan/raf.yaml que rien ne désigne), ou
 * `{ ids: [], inconnu }` quand cadence.yaml ou le plan ne se lit pas (`inconnu` nomme le fichier et l'erreur).
 */
export function planNatifLu(racine) {
  const nom = (f) => relative(racine, f) || f;
  const config = join(racine, 'cadence.yaml'); // chemins relatifs à `racine` tels quels, comme les autres lecteurs du plan (lotDuPlan)
  let plan;
  try { plan = existsSync(config) ? lireYaml(config)?.plan : undefined; } catch (e) { return { ids: [], inconnu: `${nom(config)} ne se lit pas (${premiereLigne(e)})` }; }
  if (estObjet(plan) && FORMAT_KEYS.some((k) => plan[k] != null)) return { ids: [] };
  const nomme = typeof plan === 'string' && plan.trim() !== '' ? plan : estObjet(plan) && plan.path != null ? String(plan.path) : '.cadence/raf.yaml';
  const fichier = isAbsolute(nomme) ? nomme : join(racine, nomme);
  if (!existsSync(fichier)) return { ids: [] };
  let lots;
  try { lots = lireYaml(fichier)?.lots; } catch (e) { return { ids: [], inconnu: `${nom(fichier)} ne se lit pas (${premiereLigne(e)})` }; }
  const ids = (Array.isArray(lots) ? lots : []).flatMap((l) => (estObjet(l) && ['string', 'number'].includes(typeof l.id) ? [String(l.id)] : []));
  return { ids };
}

/** Les ids des lots du plan natif de l'arbre `racine` seul (planNatifLu) ; vide sans plan natif ou s'il ne se lit pas. */
export const idsDuPlan = (racine) => planNatifLu(racine).ids;

/**
 * Les ids connus à la porte de l'arbre `racine` : ceux de son plan, puis ceux du plan de l'arbre principal du dépôt quand `racine` en est un worktree
 * (`raf add` y écrit sans commiter). Relu à chaque appel, jamais gardé. `inconnus` : chaque plan qui n'a pas pu être lu.
 */
function idsALaPorte(racine) {
  const principal = depotPrincipal(racine), ici = planNatifLu(racine);
  const la = resolve(principal) === resolve(racine) || depotPrincipal(principal) !== principal ? { ids: [] } : planNatifLu(principal);
  return { ids: [...new Set([...ici.ids, ...la.ids])], inconnus: [ici.inconnu, la.inconnu && `arbre principal : ${la.inconnu}`].filter(Boolean) };
}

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
 * absents du départ. Un fichier qui existait déjà au départ n'est jamais signalé, même modifié. Un plan illisible n'est dit que s'il y a un
 * fichier de test neuf à juger. cadence run les relit à l'intégration (v2/src/run/run.ts) : le plan a pu changer depuis la porte.
 */
export function lignesTestsDeLot(racine, ref) {
  const neufs = ref.touches().sort().filter((f) => estFichierDeTest(f) && !ref.existe(f));
  if (!neufs.length) return [];
  const { ids, inconnus } = idsALaPorte(racine);
  return [...inconnus.map((i) => `${LIGNE_TESTS_DE_LOT_INCONNUS}${i}`), ...testsDeLot(neufs, ids)
    .map(({ fichier, lot }) => `${LIGNE_TEST_DE_LOT}${fichier} (${lot}) : ranger ses cas dans le fichier de test du module touché, ou le nommer d'après ce module`)];
}

/** Vrai pour une ligne de ce module (signalement ou ids inconnus). */
export const estLigneTestsDeLot = (l) => l.startsWith(LIGNE_TEST_DE_LOT) || l.startsWith(LIGNE_TESTS_DE_LOT_INCONNUS);

/** Dit ces lignes par `out` quand la vérification entière (`mode` « verifier », jamais une écriture de base ; sans `outil` choisi) se fait contre un départ. */
export function direTestsDeLot(out, racine, { mode, outil }, ref) {
  if (ref && mode === 'verifier' && !outil) lignesTestsDeLot(racine, ref).forEach((l) => out(l));
}
