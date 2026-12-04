import { readYamlKey } from '../config/yaml-keys.js';
import { lireReferences, type References } from '../../scripts/references.mjs';
import { RafError } from '../plan/plan.js';

/**
 * Clé `references:` de cadence.yaml : `dir` pour cadence ref, `run` (liste de { mots, docs }) pour l'aiguillage de cadence run.
 * Le même code que cadence run (scripts/references.mjs) : un cadence.yaml que l'une accepte, l'autre l'accepte aussi.
 * L'ancienne forme de cadence run (une liste) est acceptée et rend `migration`, le message que la commande affiche.
 */
export function readReferencesConfig(file: string): References {
  try {
    return lireReferences(readYamlKey(file, 'references'), file);
  } catch (e) {
    throw new RafError((e as Error).message);
  }
}
