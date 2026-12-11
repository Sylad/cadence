import { isObject, readYamlKey } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan-types.js';

/** Clé `verify:` de cadence.yaml. */
export interface VerifyConfig {
  /**
   * Où `cadence verify --gate` joue la porte : absent ou `false`, toujours dans une copie jetable aux dépendances copiées,
   * même quand l'arbre principal est propre au sha (L1008) ; `true` exige l'arbre principal (refus s'il n'est pas propre au sha).
   */
  inPlace?: boolean;
}

/** Clé `verify:` de cadence.yaml. Absente : `{}`. */
export function readVerifyConfig(file: string): VerifyConfig {
  const v = readYamlKey(file, 'verify');
  if (v == null) return {};
  if (!isObject(v)) throw new RafError(`${file} : verify doit être un objet { inPlace }`);
  for (const k of Object.keys(v)) if (k !== 'inPlace') throw new RafError(`${file} : verify.${k} inconnu (attendu : inPlace)`);
  if (v.inPlace == null) return {};
  if (typeof v.inPlace !== 'boolean') throw new RafError(`${file} : verify.inPlace : true ou false attendu`);
  return { inPlace: v.inPlace };
}
