import { join } from 'node:path';
import { cacheWriteWarning, readPerfSettings } from './perf-config.js';
import { type Journal, readCache, readSousCache } from './corrections.js';
import { type Day } from './dates.js';
import { computePerf, perfWindows, readPlans, readProjectDeliveries, readProjectFailedEntries } from './perf.js';
import { RafError } from './plan.js';
import { costWarnings, type ProjectRun, readRunStates, runJournals } from './perf-runs.js';
import { escaladeDesRuns, type PerfAvecEscalade } from './perf-escalade.js';

/**
 * `cadence perf` sur un dossier : lecture seule, une RafError dit pourquoi le dossier n'est pas lisible ; `warn` reçoit les avertissements (stderr de perf).
 * L854 : les lots viennent des états de `cadence run` des projets du dossier ; les journaux de vague ne sont plus lus.
 */
export function readPerf(parent: string, today: Day, since: string | undefined, warn: (line: string) => void): PerfAvecEscalade {
  return perfOfJournals(parent, today, since, warn, (plans) => {
    const states = readRunStates(parent, [...plans.keys()]);
    if (plans.size === 0 && states.length === 0) throw new RafError(`perf : aucun projet ni état de cadence run sous ${parent}`);
    return { states, journals: runJournals(states, (project, lot) => plans.get(project)?.find((l) => l.id === lot)) };
  });
}

/** Le calcul de perf sur les journaux de lot que `source` rend à partir des plans du dossier (les runs, pour readPerf) ; la grille, les caches et les livraisons sont lus dans `parent`. */
export function perfOfJournals(parent: string, today: Day, since: string | undefined, warn: (line: string) => void, source: (plans: ReturnType<typeof readPlans>) => { states: ProjectRun[]; journals: Journal[] }): PerfAvecEscalade {
  // La grille se lit avant tout journal : une grille mal formée refuse la commande sans sortie partielle (R7).
  const { prices, currency, defaultCacheWrite } = readPerfSettings(join(parent, 'cadence.yaml'));
  const cache = readCache(join(parent, '.cadence', 'corrections.json'));
  const warnings: string[] = [];
  // Les sous-causes (L447) n'arrêtent pas perf : un cache illisible avertit et la ligne est omise.
  const sousFile = join(parent, '.cadence', 'corrections-sous-causes.json');
  let sousCache: ReturnType<typeof readSousCache> | undefined;
  let sousWarning: string | undefined;
  try {
    sousCache = readSousCache(sousFile);
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    sousWarning = `perf : ${sousFile} illisible, sous-causes n/d`;
  }
  const plans = readPlans(parent, (l) => warnings.push(l));
  const { states, journals } = source(plans);
  if (plans.size === 0 && warnings.length === 0) warnings.push(`perf : aucun plan sous ${parent}, indicateurs du plan n/d`);
  warnings.push(...costWarnings(states, prices, currency));
  const deliveries = readProjectDeliveries(parent, [...plans.keys()]);
  const failures = readProjectFailedEntries(parent, [...plans.keys()]);
  const failedDeliveries = new Map([...failures].map(([name, entries]) => [name, entries.map((e) => e.day)]));
  const result: PerfAvecEscalade = computePerf({ journals, plans, cache, ...(sousCache ? { sousCache } : {}), deliveries, failedDeliveries, failures, prices, currency, windows: perfWindows(today, since), today, since });
  result.escaladeRuns = escaladeDesRuns(since === undefined ? states : states.filter((s) => Date.parse(s.debut) >= Date.parse(since)), result.windows); // L971
  if (defaultCacheWrite) warnings.push(`perf : ${cacheWriteWarning(defaultCacheWrite)}`);
  for (const [model, lots] of Object.entries(result.cost.withoutPrice)) warnings.push(`perf : modèle sans prix dans perf.prices : ${model}, coût n/d pour ${lots} lot(s)`);
  if (sousWarning) warnings.push(sousWarning);
  warnings.forEach(warn);
  return result;
}
