import { isObject, readYamlKey } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';

interface MigrateConfig {
  /** Motifs de chemins (comme docs.sync) des fichiers que `raf migrate` laisse tels quels : ils citent docs/plan/raf.yaml sans le lire. */
  keep: string[];
}

/** Clé `migrate:` de cadence.yaml : `migrate.keep`. */
export function readMigrateConfig(file: string): MigrateConfig {
  const none: MigrateConfig = { keep: [] };
  const m = readYamlKey(file, 'migrate');
  if (m == null) return none;
  if (!isObject(m)) throw new RafError(`${file} : migrate doit être un objet { keep }`);
  for (const k of Object.keys(m)) if (k !== 'keep') throw new RafError(`${file} : migrate.${k} inconnu (attendu : keep)`);
  if (m.keep == null) return none;
  if (!Array.isArray(m.keep) || m.keep.some((x) => typeof x !== 'string' || !x.trim())) throw new RafError(`${file} : migrate.keep doit être une liste de chemins ou de motifs non vides`);
  return { keep: m.keep.map((x: string) => x.trim()) };
}
