import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function chargerProjet(dossier) {
  const json = join(dossier, 'projet.json');
  if (existsSync(json)) return JSON.parse(readFileSync(json, 'utf8'));
  return {};
}
