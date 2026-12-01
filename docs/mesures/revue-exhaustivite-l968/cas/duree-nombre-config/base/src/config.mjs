import { readFileSync } from 'node:fs';
import { lireDuree } from './duree.mjs';

export function lireConfig(chemin, options = {}) {
  const brut = JSON.parse(readFileSync(chemin, 'utf8'));
  return { delai: lireDuree(options.delai ?? brut.delai ?? '30s') };
}
