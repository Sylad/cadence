// L1073 : ce que la porte de livraison (`cadence verify --gate`) lit du cadence.yaml, en un seul endroit, pour que le tirage (`cadence suivant`,
// le moteur de lots) juge un projet avec les règles de la porte du lead. Vécu 04-12 (evatosorus L57) : porte.testReplay sur une porte composée,
// accepté par la porte du run distant (cadence 2.0.x), refusé à la livraison par celle du lead (code 2) après un run vert.
import { plafondMemoireDuFichier } from '../../scripts/plafond-memoire.mjs';
import { RafError } from '../plan/plan.js';
import { readVerifyConfig, type VerifyConfig } from '../verify/verify-config.js';
import { PorteRefusee, readPorteConfig, type PorteConfig } from './porte-config.js';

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

/**
 * `lireConfigDeLaPorte` pour le tirage : le réglage `porte.continue`, ou `PorteRefusee` avec la raison seule (sans le chemin du fichier) quand la
 * porte de cette cadence refuserait le cadence.yaml. Un fichier absent n'est pas un refus (les défauts).
 */
export function porteDuTirage(fichier: string): PorteConfig['continue'] {
  try {
    return lireConfigDeLaPorte(fichier).config.continue;
  } catch (e) {
    if (e instanceof PorteRefusee) throw e;
    const raison = (e as Error).message.split('\n')[0]!.split(`${fichier} : `).join('').replace(/^verify --gate : /, '');
    throw new PorteRefusee(fichier, raison);
  }
}
