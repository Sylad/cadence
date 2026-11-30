
import { chmodSync, cpSync, existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Racine du paquet en cours d'exécution (dist/orchestrate/ ou src/orchestrate/ → deux niveaux au-dessus). */
export const PACKAGE_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Entrées de `package.json#bin` : nom de commande → fichier de `bin/`. */
const BIN_ENTRIES = { raf: 'raf.js', cadence: 'cadence.js' };

/** Ce du paquet qui sert à l'exécution d'une vague ; node_modules est lié, jamais copié. */
// L722 : dist/repo-held.js importe scripts/arbre-non-commite.mjs ; revue L748 : dist/cli/context.js, scripts/options-raf.mjs ; L760 : dist/config.js, scripts/references.mjs ; L764 : dist/verify-gate.js, scripts/environnement-porte.mjs. L781 : dist/config-set.js, scripts/regeneration.mjs. L801 : dist/config-set.js et v2/dist/run/run.js, scripts/analyse.mjs (qui importe scripts/qualite.mjs et scripts/lot-de-config.mjs, que qualite.mjs importe aussi). L786 : dist/gate-verdict.js, scripts/verdicts-porte.mjs ; revue r1 : dist/verify-gate.js et dist/orchestrate/gate-parts.js, scripts/etapes-porte.mjs. L803 : dist/config-set.js et dist/news-writing.js, scripts/ecriture.mjs. L842 : dist/orchestrate/baseline.js et workers.js, scripts/rouges-porte.mjs. L838 : dist/config-set.js et v2/dist/run/run.js, scripts/porte-rapide.mjs. Revue L931 : dist/suivant.js et v2/dist/bench, scripts/verrou-banc.mjs.
const COPIED = ['bin', 'dist', 'templates', 'agents', 'skills', 'scripts/qualite.mjs', 'scripts/qualite.d.mts', 'scripts/arbre-non-commite.mjs', 'scripts/arbre-non-commite.d.mts', 'scripts/options-raf.mjs', 'scripts/options-raf.d.mts', 'scripts/references.mjs', 'scripts/references.d.mts', 'scripts/environnement-porte.mjs', 'scripts/environnement-porte.d.mts', 'scripts/regeneration.mjs', 'scripts/regeneration.d.mts', 'scripts/analyse.mjs', 'scripts/analyse.d.mts', 'scripts/ecriture.mjs', 'scripts/ecriture.d.mts', 'scripts/lot-de-config.mjs', 'scripts/lot-de-config.d.mts', 'scripts/verdicts-porte.mjs', 'scripts/verdicts-porte.d.mts', 'scripts/etapes-porte.mjs', 'scripts/etapes-porte.d.mts', 'scripts/rouges-porte.mjs', 'scripts/rouges-porte.d.mts', 'scripts/porte-rapide.mjs', 'scripts/porte-rapide.d.mts', 'scripts/verrou-banc.mjs', 'scripts/verrou-banc.d.mts', 'package.json'];

const toolDirOf = (waveDir: string) => join(waveDir, 'tool');

/** Refus de prendre l'instantané (avant toute copie) : le message dit quoi faire. */
class SnapshotRefusal extends Error {}

/**
 * Le `node_modules` où les dépendances du paquet se résolvent réellement : celui du paquet, ou — installation npx ou
 * locale — un dossier parent. On résout `yaml` depuis le paquet et on remonte jusqu'à son `node_modules`.
 */
function resolveModulesDir(packageRoot: string): string {
  let file: string;
  try {
    file = createRequire(join(packageRoot, 'package.json')).resolve('yaml');
  } catch {
    throw new SnapshotRefusal(`dépendances introuvables : « yaml » ne se résout pas depuis ${packageRoot} (installation incomplète ?) — instantané impossible, aucune vague lancée`);
  }
  const marker = `${sep}node_modules${sep}`;
  const at = file.lastIndexOf(marker);
  if (at < 0) throw new SnapshotRefusal(`dépendances introuvables : « yaml » résolu hors de tout node_modules (${file}) — instantané impossible, aucune vague lancée`);
  return file.slice(0, at + marker.length - 1);
}

/** Instantané du paquet dans `<vague>/tool/` : le code, les gabarits et les agents d'une vague ne bougent plus. */
export function takeSnapshot(waveDir: string, packageRoot: string): string {
  const modules = resolveModulesDir(packageRoot); // avant toute copie
  const tool = toolDirOf(waveDir);
  mkdirSync(tool, { recursive: true });
  for (const name of COPIED) {
    const from = join(packageRoot, name);
    if (!existsSync(from)) continue;
    mkdirSync(dirname(join(tool, name)), { recursive: true });
    cpSync(from, join(tool, name), { recursive: true });
  }
  symlinkSync(modules, join(tool, 'node_modules'), 'dir');
  // Comme npm à l'installation : `raf` et `cadence` sont les bin/*.js de la copie (shebang `env node` conservé).
  for (const [name, target] of Object.entries(BIN_ENTRIES)) {
    const js = join(tool, 'bin', target);
    if (!existsSync(js)) continue;
    chmodSync(js, 0o755);
    symlinkSync(target, join(tool, 'bin', name));
  }
  return tool;
}
