// Un lot peut être démarré sans que le plan le dise encore. `raf start` sur une branche tenue va au plan en attente, et un
// `cadence run --lot` sert un lot que personne n'a démarré. Le tour, raf next et les ressources libres le voient pourtant en cours : sinon le lead
// relancerait le lot pendant son propre run, ou un lot qui partage sa ressource `uses:`.
import { parseArgs } from 'node:util';
import { lotsDuRun } from '../../scripts/fournee-run.mjs';
import { OPTIONS_RAF } from '../../scripts/options-raf.mjs';
import { runsOf } from '../registre/registry.js';
import { readPending } from '../repo/repo-held.js';
import { refusArguments } from './arguments-raf.js';
import type { Lot } from './plan.js';

/** Le lot qu'une écriture en attente démarrera, ou null : une autre écriture, ou un `raf start L1 L2` d'avant L1385, écarté à l'application. */
export function lotDemarre(argv: string[]): string | null {
  const { positionals: [command, ...rest], values } = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS_RAF, strict: false });
  return command === 'start' && refusArguments(command, rest, values) === null ? (rest[0] ?? null) : null;
}

/** Les lots du dépôt `root` démarrés hors du plan, avec ce qui les démarre : « raf start en attente » ou « cadence run <id> » (run vivant de `home`). */
export function startedElsewhere(root: string, home: string): Map<string, string> {
  const out = new Map<string, string>();
  try {
    for (const w of readPending(root)) {
      const lot = lotDemarre(w.argv);
      if (lot) out.set(lot, 'raf start en attente');
    }
  } catch {
    // plan en attente illisible : raf attente le dit
  }
  for (const r of runsOf(home, root)) {
    for (const lot of lotsDuRun(r)) if (!out.has(lot)) out.set(lot, `cadence run ${r.id}`); // L1346 : tous les lots d'une fournée
  }
  return out;
}

/** Les lots du plan, ceux de `started` encore todo vus `doing` (pour `nextUp`) ; le plan lui-même n'est pas touché. */
export const withStarted = (lots: Lot[], started: Map<string, string>): Lot[] =>
  started.size ? lots.map((l) => (l.status === 'todo' && started.has(l.id) ? { ...l, status: 'doing' as const } : l)) : lots;
