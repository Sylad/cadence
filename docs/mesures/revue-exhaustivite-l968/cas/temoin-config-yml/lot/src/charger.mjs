import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Lecteur YAML minimal : des lignes « clé: valeur ». */
function lireYaml(texte) {
  const lignes = texte.split('\n').filter((l) => l.includes(':') && !l.trimStart().startsWith('#'));
  return Object.fromEntries(lignes.map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
}

export function chargerProjet(dossier) {
  const json = join(dossier, 'projet.json');
  if (existsSync(json)) return JSON.parse(readFileSync(json, 'utf8'));
  for (const nom of ['projet.yaml', 'projet.yml']) {
    const yaml = join(dossier, nom);
    if (existsSync(yaml)) return lireYaml(readFileSync(yaml, 'utf8'));
  }
  return {};
}
