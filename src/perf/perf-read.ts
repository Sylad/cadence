import { existsSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { cacheWriteWarning, readPerfSettings } from './perf-config.js';
import { tryGit } from '../git.js';
import { findProjects, isProject } from '../lead/lead.js';
import { type Journal, readCache, readSousCache } from '../corrections/corrections.js';
import { type Day } from '../dates.js';
import { computePerf, perfWindows, readPlans, readProjectDeliveries, readProjectFailedEntries } from './perf.js';
import { RafError } from '../plan/plan.js';
import { costWarnings, type ProjectRun, readRunStates, runJournals } from './perf-runs.js';
import { escaladeDesRuns, type PerfAvecEscalade } from './perf-escalade.js';
import { compactagesDesRuns } from './perf-compactage.js';

/**
 * Ce que perf lit : `parent`, le dossier des projets et de leurs `.cadence-run` ; `projects`, les seuls projets lus (tous ceux du dossier sans lui) ;
 * `settings`, les dossiers où chercher la grille (`cadence.yaml`) et le cache des causes (`.cadence/corrections.json`), le premier qui en a un l'emporte.
 */
interface PerfScope {
  parent: string;
  projects?: string[];
  settings: string[];
}

/**
 * Le périmètre de `cadence perf <dir>` : un dossier de projets est lu tel quel (R22) ; lancé dans un dépôt — `dir` est un projet, ou n'a aucun projet
 * dessous et un projet au-dessus (un sous-dossier du dépôt) —, perf lit ce seul projet, vu depuis son dossier parent, là où `cadence run` tient ses états.
 * Une copie de travail git (une worktree de cadence run) se lit comme le dépôt principal : c'est lui que nomment les états de run.
 */
function perfScope(dir: string): PerfScope {
  const root = isProject(dir) ? dir : findProjects(dir, 2).length ? null : projectAbove(dir);
  if (!root) return { parent: dir, settings: [dir] };
  const main = mainCheckout(root);
  return { parent: dirname(main), projects: [main], settings: [main, dirname(main)] };
}

function projectAbove(dir: string): string | null {
  for (let d = dirname(dir); d !== dirname(d); d = dirname(d)) if (isProject(d)) return d;
  return null;
}

/** Le même projet dans la copie principale du dépôt quand `root` est dans une worktree git ; `root` sinon (pas de dépôt, déjà la copie principale). */
function mainCheckout(root: string): string {
  const common = tryGit(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const top = tryGit(root, ['rev-parse', '--show-toplevel']);
  if (!common || !top || basename(common) !== '.git') return root;
  const main = join(dirname(common), relative(top, root));
  return main !== root && isProject(main) ? main : root;
}

/**
 * `cadence perf` sur un dossier : lecture seule, une RafError dit pourquoi le dossier n'est pas lisible ; `warn` reçoit les avertissements (stderr de perf).
 * Les lots viennent des états de `cadence run` des projets du dossier.
 * Lancé dans un dépôt (racine ou sous-dossier), perf lit le plan de ce dépôt (perfScope).
 */
export function readPerf(dir: string, today: Day, since: string | undefined, warn: (line: string) => void): PerfAvecEscalade {
  const scope = perfScope(dir);
  const { parent } = scope;
  return perfOfJournals(scope, today, since, warn, (plans) => {
    const states = readRunStates(parent, [...plans.keys()]);
    if (plans.size === 0 && states.length === 0) throw new RafError(`perf : aucun projet ni état de cadence run sous ${parent}`);
    return { states, journals: runJournals(states, (project, lot) => plans.get(project)?.find((l) => l.id === lot)) };
  });
}

/**
 * Le calcul de perf sur les journaux de lot que `source` rend à partir des plans du dossier (les runs, pour readPerf) ; la grille, les caches et les livraisons
 * sont lus dans `folder` (un dossier), ou selon le périmètre de perfScope.
 */
export function perfOfJournals(
  folder: string | PerfScope, today: Day, since: string | undefined, warn: (line: string) => void,
  source: (plans: ReturnType<typeof readPlans>) => { states: ProjectRun[]; journals: Journal[] },
): PerfAvecEscalade {
  const scope: PerfScope = typeof folder === 'string' ? { parent: folder, settings: [folder] } : folder;
  const { parent } = scope;
  // La grille se lit avant tout journal : une grille mal formée refuse la commande sans sortie partielle (R7).
  const { prices, currency, defaultCacheWrite } = perfSettingsOf(scope.settings);
  const cache = readCache(firstExisting(scope.settings, join('.cadence', 'corrections.json')));
  const warnings: string[] = [];
  // Les sous-causes n'arrêtent pas perf : un cache illisible avertit et la ligne est omise.
  const sousFile = firstExisting(scope.settings, join('.cadence', 'corrections-sous-causes.json'));
  let sousCache: ReturnType<typeof readSousCache> | undefined;
  let sousWarning: string | undefined;
  try {
    sousCache = readSousCache(sousFile);
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    sousWarning = `perf : ${sousFile} illisible, sous-causes n/d`;
  }
  const plans = readPlans(parent, (l) => warnings.push(l), scope.projects);
  const { states, journals } = source(plans);
  if (plans.size === 0 && warnings.length === 0) warnings.push(`perf : aucun plan sous ${parent}, indicateurs du plan n/d`);
  warnings.push(...costWarnings(states, prices, currency));
  const deliveries = readProjectDeliveries(parent, [...plans.keys()]);
  const failures = readProjectFailedEntries(parent, [...plans.keys()]);
  const failedDeliveries = new Map([...failures].map(([name, entries]) => [name, entries.map((e) => e.day)]));
  const result: PerfAvecEscalade = computePerf({
    journals, plans, cache, ...(sousCache ? { sousCache } : {}), deliveries, failedDeliveries, failures, prices, currency,
    windows: perfWindows(today, since), today, since,
  });
  const mesures = since === undefined ? states : states.filter((s) => Date.parse(s.debut) >= Date.parse(since));
  result.escaladeRuns = escaladeDesRuns(mesures, result.windows);
  result.compactagesRuns = compactagesDesRuns(mesures, result.windows);
  if (defaultCacheWrite) warnings.push(`perf : ${cacheWriteWarning(defaultCacheWrite)}`);
  for (const [model, lots] of Object.entries(result.cost.withoutPrice)) warnings.push(`perf : modèle sans prix dans perf.prices : ${model}, coût n/d pour ${lots} lot(s)`);
  if (sousWarning) warnings.push(sousWarning);
  warnings.forEach(warn);
  return result;
}

/** Le fichier `file` du premier dossier de `dirs` qui l'a ; celui du premier dossier quand aucun ne l'a (lecteurs tolérants au fichier absent). */
function firstExisting(dirs: string[], file: string): string {
  return dirs.map((d) => join(d, file)).find((f) => existsSync(f)) ?? join(dirs[0], file);
}

/** La grille du premier `cadence.yaml` de `dirs` qui déclare `perf` (celui du dépôt, sinon celui du dossier au-dessus). */
function perfSettingsOf(dirs: string[]): ReturnType<typeof readPerfSettings> {
  let first: ReturnType<typeof readPerfSettings> | undefined;
  for (const d of dirs) {
    const s = readPerfSettings(join(d, 'cadence.yaml'));
    if (s.prices !== null || s.currency !== undefined) return s;
    first ??= s;
  }
  return first ?? { prices: null };
}
