// L1073 : ce que la porte de livraison (`cadence verify --gate`) lit du cadence.yaml, en un seul endroit, pour que le tirage (`cadence suivant`,
// le moteur de lots) juge un projet avec les règles de la porte du lead. Vécu 04-12 (evatosorus L57) : porte.testReplay sur une porte composée,
// accepté par la porte du run distant (cadence 2.0.x), refusé à la livraison par celle du lead (code 2) après un run vert.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plafondMemoireDuFichier } from '../../scripts/plafond-memoire.mjs';
import { RafError } from '../plan/plan-types.js';
import { lireCopie, texteAuSha } from '../verify/config-au-sha.js';
import { readVerifyConfig, type VerifyConfig } from '../verify/verify-config.js';
import { PorteRefusee, readPorteConfig, type PorteConfig } from './porte-config.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

/** Ce que `verify --gate` lit du cadence.yaml : la porte, `verify:` et `run.memoryMax` (défaut 8G, CADENCE_MEMORY_MAX le remplace). */
interface ConfigDeLaPorte {
  memoryMax: string | null;
  config: PorteConfig;
  verify: VerifyConfig;
}

/** `run.memoryMax` lu par verify --gate ; mal formé, refusé avant la porte. */
function memoireDeLaPorte(fichier: string): string | null {
  try {
    return plafondMemoireDuFichier(fichier);
  } catch (e) {
    throw new RafError(`verify --gate : ${(e as Error).message}`);
  }
}

/** La config de la porte de `fichier` ; `nom` : ce que les messages appellent le fichier. Lève ce que la porte refuse. */
export function lireConfigDeLaPorte(fichier: string, nom = fichier): ConfigDeLaPorte {
  return { memoryMax: memoireDeLaPorte(fichier), config: readPorteConfig(fichier, nom), verify: readVerifyConfig(fichier) };
}

/** La raison d'un refus de la porte, sans le chemin du fichier ni le préfixe de verify --gate (une ligne de tour lisible). */
export function raisonDuRefus(e: unknown, fichier: string): string {
  if (e instanceof PorteRefusee) return e.refus;
  return (e as Error).message.split('\n')[0]!.split(`${fichier} : `).join('').replace(/^verify --gate : /, '');
}

/** Le sha court de HEAD dans `racine`, ou null (pas un dépôt git, ou dépôt sans commit). */
function teteDe(racine: string): string | null {
  const r = gitSpawnSync(['rev-parse', '--verify', '-q', 'HEAD^{commit}'], { cwd: racine, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

/**
 * `lireConfigDeLaPorte` pour le tirage : le réglage `porte.continue` du cadence.yaml de `racine`, ou `PorteRefusee` avec la raison seule (sans le chemin
 * du fichier) quand la porte de cette cadence refuserait le cadence.yaml. Un fichier absent n'est pas un refus (les défauts). L1073 (revue) : le
 * cadence.yaml de HEAD est jugé aussi quand il diffère de celui de l'arbre : un run part du commit, pas de l'arbre du lead ; une config corrigée dans
 * l'arbre mais pas commitée partirait encore refusée (« au commit HEAD abc1234 : … »), et l'inverse est refusé aussi (le prochain commit l'emporterait).
 * Un HEAD illisible (clone partiel) est un refus qui le dit, jamais « accepté ».
 */
export function porteDuTirage(racine: string): PorteConfig['continue'] {
  const arbre = join(racine, 'cadence.yaml');
  let reglage: PorteConfig['continue'];
  try {
    reglage = lireConfigDeLaPorte(arbre).config.continue;
  } catch (e) {
    throw new PorteRefusee(arbre, raisonDuRefus(e, arbre));
  }
  const tete = teteDe(racine);
  if (tete === null) return reglage;
  const nom = `cadence.yaml de HEAD (${tete.slice(0, 7)})`;
  try {
    const texte = texteAuSha(racine, tete);
    if (texte !== null && (!existsSync(arbre) || readFileSync(arbre, 'utf8') !== texte)) lireCopie(texte, nom, lireConfigDeLaPorte);
  } catch (e) {
    throw new PorteRefusee(arbre, `au commit HEAD ${tete.slice(0, 7)} : ${raisonDuRefus(e, nom)}`);
  }
  return reglage;
}

