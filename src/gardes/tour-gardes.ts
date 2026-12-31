// L922 : ce que les mécanismes portés de D-43 ajoutent à `lead tour` : les gardes débranchées (t9), les runs rendus pour une connexion perdue (t11)
// et les failles connues des dépendances (t10).
import { basename, join } from 'node:path';
import { readYamlKey } from '../config/yaml-keys.js';
import { depuisSonDossier } from '../registre/reprise.js';
import { etatsDesDepots } from '../../scripts/runs-du-lot.mjs';
import { tourSecuriteLines } from './securite.js';
import { lignesVerification } from './verifier.js';

/** Les runs rendus en état « connexion » (cadence run, L922/t11) des dépôts `roots`, non clos ; un run lancé d'un worktree est de son dépôt (L1139). */
const lignesConnexion = (roots: string[]): string[] => etatsDesDepots(roots).filter(({ etat }) => etat.etat === 'connexion' && !etat.clos).map(({ depot, etat }) =>
  `⚠ connexion : run ${basename(depot)} ${etat.id} rendu sans session, Claude Code déconnecté · se reconnecter (claude, /login), relancer, puis ${
    depuisSonDossier({ repo: etat.repo, depot }, `cadence run --clore ${etat.id}`)}`);

/** La vérification des gardes ne vaut que pour un dossier où `cadence init` les a posées (clé `gardes:`). */
function lignesGardes(parent: string, env: NodeJS.ProcessEnv): string[] {
  try {
    return readYamlKey(join(parent, 'cadence.yaml'), 'gardes') == null ? [] : lignesVerification(parent, env);
  } catch {
    return []; // un cadence.yaml illisible a déjà sa ligne d'erreur en tête de tour
  }
}

/** Les lignes ⚠ de L922 dans `lead tour`, après la jauge du quota. */
export function tourGardesLines(parent: string, env: NodeJS.ProcessEnv, roots: string[], now: Date): string[] {
  return [...lignesGardes(parent, env), ...lignesConnexion(roots), ...tourSecuriteLines(roots, parent, env, now)];
}
