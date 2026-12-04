// Part de la machine de chaque session (L350) : le 26-10, 32 cœurs et 4 sessions, vitest à 31 workers par suite, et des tests qui passaient seuls rougissaient ensemble.

import { jestTestFiles, nodeTestFiles, nodeTestRan, testDurationMs, timeoutLimits } from './baseline.js';
import { NO_TEST_RAN, replayFile, replayRanFile, shellArg } from '../../scripts/rouges-porte.mjs';
import { entierPositif, partDeLaMachine } from '../../scripts/workers-charge.mjs'; // L812/t1 : un seul calcul de la part de la machine

// L842 : le fichier d'un rouge, la preuve qu'un rejeu l'a joué et la porte composée vivent dans scripts/rouges-porte.mjs, partagés avec la porte de `cadence run`.
export { isComposedGate, replayFile, replayRanFile, shellArg } from '../../scripts/rouges-porte.mjs';

/** Variable posée dans l'environnement des sessions et de la porte : le nombre de workers que leurs lanceurs de tests ont le droit d'ouvrir. */
export const TEST_WORKERS_ENV = 'CADENCE_TEST_WORKERS';

/** Cœurs ÷ plafond de sessions, arrondi vers le bas, jamais moins de 1 : le calcul de scripts/workers-charge.mjs, un seul pour toutes les portes (L812/t1). */
export function testWorkers(cores: number, cap: number): number {
  return partDeLaMachine(cores, cap);
}

/** La part de machine d'une porte : la valeur CADENCE_TEST_WORKERS de l'environnement du lanceur quand c'est un entier positif (réglage de l'humain), sinon le calcul. */
export function testWorkersFrom(env: Record<string, string | undefined>, cores: number, cap: number): number {
  return entierPositif(env[TEST_WORKERS_ENV]) ?? testWorkers(cores, cap);
}

/**
 * Le fichier à rejouer pour chaque nom rouge de `output` : le « location: » de node --test d'abord (L514 : un titre libre n'est pas un chemin, même s'il n'a pas d'espace), puis le nom (vitest, pytest), puis le fichier FAIL de jest.
 * `nodeTitles` dit si le nom est un titre node --test : son rejeu vert ne s'imprime pas avec son fichier, il se prouve par sa ligne « ok N - titre » (`nodeTestRan`).
 */
function fileResolver(output: string): { (n: string): string | null; nodeTitles: Map<string, string> } {
  const jest = jestTestFiles(output);
  const nodeTitles = nodeTestFiles(output);
  return Object.assign((n: string): string | null => (nodeTitles.has(n) ? nodeTitles.get(n)! : (replayFile(n) ?? jest.get(n) ?? null)), { nodeTitles });
}

/** Rejeux d'un test rouge de la porte, seul (L354) : rouge aux deux, il est compté. */
const REPLAYS = 2;

/** Un test vert seul mais à au moins cette part de son délai est un « délai trop juste » (L510) : 25 s pour 30 s le 31-10 (warhammer L61). */
const TIGHT_RATIO = 0.8;

/** Un test dont le rejeu seul a duré `ms` pour un délai de `limit` ms. */
export interface TightTest {
  test: string;
  ms: number;
  limit: number;
}

/**
 * Rejoue SEULS les tests `names` rouges dans `output` (L354, L387) : `run` exécute la commande `template` où `{files}` devient les fichiers de ces tests, dans le dossier de l'appelant (worktree du lot, de la ligne de base ou de `verify --gate`).
 * Un test vert à un rejeu est `unstable` (et `tight` quand sa durée seul est près de son délai, L510) ; rouge aux `REPLAYS` rejeux, ou sans fichier désignable (rien à rejouer seul), il reste dans `red`.
 */
export async function replayRed(run: (command: string) => Promise<{ code: number; output: string }>, template: string, names: string[], output: string): Promise<{ red: string[]; unstable: string[]; tight: TightTest[] }> {
  const fileOf = fileResolver(output);
  let red = [...new Set(names)];
  const unstable: string[] = [];
  const tight: TightTest[] = [];
  const limits = timeoutLimits(output);
  for (let i = 0; i < REPLAYS; i++) {
    const replayable = red.filter((n) => fileOf(n));
    const files = [...new Set(replayable.map((n) => fileOf(n)!))];
    if (!files.length) break;
    const r = await run(template.replaceAll('{files}', () => files.map(shellArg).join(' ')));
    // Seul un rejeu qui sort en 0 en ayant exécuté le FICHIER du test vaut vert. Un rejeu en échec ne conclut rien pour un test qu'il ne nomme pas : sur une porte composée (`a && b`) les fichiers n'atteignent que le dernier lanceur, un premier lanceur qui rougit coupe avant lui. Un rejeu sans test exécuté (filtre sans fichier, `passWithNoTests`) sort en 0 sans rien prouver, et un lanceur qui ignore sans rien dire un fichier qu'il ne trouve pas (vitest d'un autre espace de travail) sort en 0 sans l'avoir joué : le fichier doit figurer, chemin entier, sur une ligne du lanceur de la sortie du rejeu, hors écho de la commande par npm/pnpm/yarn (`replayRanFile`). Un test node --test vert n'imprime pas son fichier : sa preuve est sa ligne « ok N - titre » (`nodeTestRan`, L514).
    const ran = r.code === 0 && !NO_TEST_RAN.test(r.output);
    const passed = ran ? replayable.filter((n) => (fileOf.nodeTitles.has(n) ? nodeTestRan(r.output, n) : replayRanFile(r.output, fileOf(n)!))) : [];
    unstable.push(...passed);
    // L510 : vert seul mais expiré dans la suite, et la durée du rejeu est près du délai : le test est trop juste, pas bugué. Sans délai lu dans la suite ou sans durée lisible au rejeu, rien n'est dit.
    for (const n of passed) {
      const limit = limits.get(n);
      const ms = limit ? testDurationMs(r.output, n, fileOf(n)!) : null;
      if (limit && ms !== null && ms >= TIGHT_RATIO * limit) tight.push({ test: n, ms, limit });
    }
    red = red.filter((n) => !passed.includes(n));
  }
  return { red, unstable, tight };
}
