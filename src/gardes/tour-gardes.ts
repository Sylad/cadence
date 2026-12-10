// L922 : ce que les mécanismes portés de D-43 ajoutent à `lead tour` : les gardes débranchées (t9), les runs rendus pour une connexion perdue (t11)
// et les failles connues des dépendances (t10).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readYamlKey } from '../config/yaml-keys.js';
import { tourSecuriteLines } from './securite.js';
import { lignesVerification } from './verifier.js';

/** Les runs rendus en état « connexion » (cadence run, L922/t11) des dépôts `roots`, non clos. */
function lignesConnexion(roots: string[]): string[] {
  const voulus = new Set(roots);
  return [...new Set(roots.map((r) => join(dirname(r), '.cadence-run')))].filter((d) => existsSync(d)).flatMap((d) =>
    readdirSync(d).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
      try {
        const e = JSON.parse(readFileSync(join(d, f), 'utf8')) as { id?: string; repo?: string; etat?: string; clos?: unknown };
        return e.etat === 'connexion' && e.repo && voulus.has(e.repo) && !e.clos
          ? [`⚠ connexion : run ${basename(e.repo)} ${e.id} rendu sans session, Claude Code déconnecté · se reconnecter (claude, /login), relancer, puis cadence run --clore ${e.id}`]
          : [];
      } catch {
        return [];
      }
    }));
}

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
