// Le contenu d'un arbre git pour le golden master (L1043) : une empreinte qui porte sur le contenu NORMALISÉ de chaque blob, jamais sur son sha,
// qui change avec un chemin du cas ou la version du paquet écrits dans un fichier suivi. Utilisé par etatGit (scripts/golden-master.mjs).
import { execFileSync } from 'node:child_process';
import { contenuNormalise, empreinte } from './golden-master-rendu.mjs';

/** Le contenu brut de chaque blob nommé : { sha → Buffer }, lu en un appel (`git cat-file --batch`). */
function lireBlobs(cwd, env, shas) {
  const uniques = [...new Set(shas)];
  const lus = new Map();
  if (uniques.length === 0) return lus;
  const sortie = execFileSync('git', ['cat-file', '--batch'], { cwd, env, input: `${uniques.join('\n')}\n`, maxBuffer: 1 << 30, stdio: 'pipe' });
  let i = 0;
  for (const sha of uniques) {
    const fin = sortie.indexOf(10, i);
    const taille = Number(sortie.toString('latin1', i, fin).split(' ')[2]);
    lus.set(sha, sortie.subarray(fin + 1, fin + 1 + taille));
    i = fin + 1 + taille + 1;
  }
  return lus;
}

/**
 * L'empreinte de l'arbre entier `arbre` : chemins, modes et empreinte du contenu normalisé (`norm`) de chaque blob ; un sous-module garde son sha
 * normalisé. `cache` (sha de blob → empreinte) sert d'un commit à l'autre d'un même état.
 */
export function empreinteArbre(cwd, env, arbre, norm, cache = new Map()) {
  const liste = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-tree', '-r', '-z', '--full-tree', arbre], { cwd, env, encoding: 'utf8', stdio: 'pipe' });
  const entrees = liste.split('\0').filter(Boolean).map((l) => {
    const tab = l.indexOf('\t');
    const [mode, type, sha] = l.slice(0, tab).split(' ');
    return { mode, type, sha, chemin: l.slice(tab + 1) };
  });
  const lus = lireBlobs(cwd, env, entrees.filter((e) => e.type === 'blob' && !cache.has(e.sha)).map((e) => e.sha));
  for (const [sha, brut] of lus) cache.set(sha, empreinte(contenuNormalise(brut, norm)));
  const lignes = entrees.map((e) => `${e.mode} ${e.type} ${e.type === 'blob' ? cache.get(e.sha) : norm.texte(e.sha)}\t${norm.texte(e.chemin)}`);
  return empreinte(lignes.join('\0'));
}
