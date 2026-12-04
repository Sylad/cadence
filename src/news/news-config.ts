import { isObject, readYamlKey } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';

interface NewsConfig {
  /** Longueur maximale (caractères) d'un titre public, celle que la page Plan du site applique au build. Absente : aucune limite déclarée. */
  publicTitleMax?: number;
}

/** Clé `news:` de cadence.yaml. */
export function readNewsConfig(file: string): NewsConfig {
  const n = readYamlKey(file, 'news');
  if (n == null) return {};
  if (!isObject(n)) throw new RafError(`${file} : news doit être un objet { publicTitleMax }`);
  for (const k of Object.keys(n)) if (k !== 'publicTitleMax') throw new RafError(`${file} : news.${k} inconnu (attendu : publicTitleMax)`);
  if (n.publicTitleMax == null) return {};
  if (typeof n.publicTitleMax !== 'number' || !Number.isInteger(n.publicTitleMax) || n.publicTitleMax < 1) throw new RafError(`${file} : news.publicTitleMax : nombre entier de caractères (≥ 1) attendu`);
  return { publicTitleMax: n.publicTitleMax };
}
