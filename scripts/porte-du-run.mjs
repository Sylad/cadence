// Les étapes de la porte d'un cadence run, lues dans le cadence.yaml d'un arbre (le worktree du run, ou l'arbre principal). Un seul lecteur pour la porte
// jouée (v2/src/run/run.ts), les outils cherchés au lancement et ceux de la reprise --reponse (environnement-run.mjs, L1240). JavaScript, comme
// etapes-porte.mjs : v2 l'importe hors de son rootDir ; sa déclaration est porte-du-run.d.mts.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { etapeAnalyse } from './analyse.mjs';
import { clePorte, lireEtapes } from './etapes-porte.mjs';
import { lirePorteRapide } from './porte-rapide.mjs';

/** Le cadence.yaml de `repo`, lu ; null s'il n'y en a pas ; lève s'il est illisible. */
export function cadenceYaml(repo) {
  const f = join(repo, 'cadence.yaml');
  return existsSync(f) ? parse(readFileSync(f, 'utf8')) : null;
}

/**
 * Les étapes de verify --gate (etapes-porte.mjs : build puis test, en chaîne ou en parties) ; `refus` : cadence.yaml que verify --gate refuserait, rien
 * n'est joué ni noté. L'analyse (clé analyse:, analyse.mjs) après le build, avant les tests, contre `cible`. run.fastGate mal formé : refus aussi.
 */
export function etapesDeCadenceYaml(repo, cible = 'main') {
  const doc = cadenceYaml(repo), cle = clePorte(doc), o = cle.valeur ?? {};
  if (cle.refus) return { commandes: [], tests: [], refus: cle.refus };
  const p = lireEtapes(o), a = etapeAnalyse(doc?.analyse, cible);
  if (p.refus !== undefined || a.refus !== undefined) return { commandes: [], tests: [], refus: p.refus !== undefined ? `porte.${p.refus}` : a.refus };
  let rapide;
  try { rapide = lirePorteRapide(doc?.run, o, 'cadence.yaml'); } catch (x) { return { commandes: [], tests: [], refus: x.message }; }
  const [build, ...reste] = p.etapes, avant = build?.nom === 'build' ? build.commandes : [];
  const tests = (avant.length ? reste : p.etapes).flatMap((x) => x.commandes);
  return { commandes: [...avant, ...a.commandes, ...tests], tests, rapide };
}

/** L1240 : les commandes de la porte de `repo`, relues maintenant ; null quand elle ne se lit pas (pas de cadence.yaml, YAML illisible, porte refusée). */
export function commandesRelues(repo, cible) {
  try {
    if (!cadenceYaml(repo)) return null;
    const { commandes, refus } = etapesDeCadenceYaml(repo, cible);
    return refus === undefined ? commandes : null;
  } catch {
    return null;
  }
}
