import { dirname, join } from 'node:path';
import { readYamlFile } from '../config/yaml-keys.js';
import { median } from '../perf/percentile.js';
import { clePorte } from '../../scripts/cle-porte.mjs';
import { commandeDerivee, lirePorteRapide } from '../../scripts/porte-rapide.mjs';
import { runsDuDepot } from '../../scripts/runs-du-lot.mjs';

/** À partir de ce nombre de portes complètes la médiane se lit ; au-delà de cette durée, `run.fastGate` vaut d'être déclaré (L1293). */
const SLOW_GATE_MIN_RUNS = 5;
const SLOW_GATE_SECONDS = 300;

/** Un projet aux portes complètes lentes et sans `run.fastGate` ; `derivable` : la commande ciblée se dérive de son `porte.test` (`fastGate: true` suffit). */
export interface SlowGate {
  gates: number;
  medianSeconds: number;
  derivable: boolean;
}

/** `undefined` : la clé est déclarée, même mal formée (la porte du run dit alors laquelle et pourquoi), ou cadence.yaml est illisible ou refusé. */
function sansPorteRapide(repo: string): { derivable: boolean } | undefined {
  const file = join(repo, 'cadence.yaml');
  try {
    const doc = readYamlFile(file) as { run?: unknown } | null | undefined;
    const { valeur, refus } = clePorte(doc), porte = valeur as { test?: unknown } | undefined;
    if (refus) return undefined; // orchestrate: (ancien nom) : la ligne « porte refusée » du tour donne le geste, cadence migrate
    return lirePorteRapide(doc?.run, porte, file) ? undefined : { derivable: commandeDerivee(porte?.test) !== null };
  } catch {
    return undefined;
  }
}

/** La durée des portes complètes de ce dépôt dans ses états de run : `portes[]` de portée connue (`ciblee: false`) et de durée écrite, vertes ou rouges. */
function fullGateSeconds(repo: string): number[] {
  return runsDuDepot(join(dirname(repo), '.cadence-run'), repo)
    .flatMap((s) => (Array.isArray(s.portes) ? s.portes : []))
    .flatMap((p) => (p?.ciblee === false && typeof p.duree_s === 'number' ? [p.duree_s] : []));
}

/** Le champ `slowGate` d'une ligne du tour ; vide avec la clé, sous 5 portes complètes, ou à 5 min de médiane et moins. */
export function slowGateField(repo: string): { slowGate?: SlowGate } {
  const sans = sansPorteRapide(repo);
  if (!sans) return {};
  const durees = fullGateSeconds(repo), m = median(durees);
  return m === null || durees.length < SLOW_GATE_MIN_RUNS || m <= SLOW_GATE_SECONDS ? {}
    : { slowGate: { gates: durees.length, medianSeconds: m, derivable: sans.derivable } };
}

/** La phrase du signalement, sans le nom du projet. */
export function slowGateText(g: SlowGate): string {
  const minutes = (g.medianSeconds / 60).toFixed(1).replace('.', ',');
  const geste = g.derivable ? 'à ajouter sous run: dans cadence.yaml : `fastGate: true`'
    : 'à déclarer dans cadence.yaml : run.fastGate.command, la commande qui joue les tests liés à {files} (par exemple `npx jest --findRelatedTests {files}`)';
  return `porte lente sans porte rapide : ${minutes} min de médiane sur ${g.gates} portes complètes, run.fastGate n'est pas déclaré · `
    + `${geste} · docs/config.md`;
}

/** Une ligne par projet concerné ; rien quand aucun ne l'est. */
export function tourSlowGateLines(rows: { project: string; slowGate?: SlowGate }[]): string[] {
  return rows.flatMap((r) => (r.slowGate ? [`${r.project} · ${slowGateText(r.slowGate)}`] : []));
}
