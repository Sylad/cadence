// corrections et perf : les mesures du workflow, sans modèle ni écriture.
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { join, resolve } from 'node:path';
import { type Day } from '../dates.js';
import { RafError } from '../plan/plan.js';
import { renderTestsSansCode, testsSansCode } from '../corrections/corrections-sans-code.js';
import { bugCodeOf, bugCodePasses, measure, readCache, readSousCache, renderReport, runsOf, sampleKeys } from '../corrections/corrections.js';
import { classify } from './classify-run.js';
import { readPlans, renderPerf } from '../perf/perf.js';
import { readRunStates, runJournals, runsBetween } from '../perf/perf-runs.js';
import { renderInspection } from '../inspect/inspect.js';
import { inspectFolder } from '../inspect/inspect-read.js';
import { readPerf } from '../perf/perf-read.js';
import { compactagesLines } from '../perf/perf-compactage.js';
import { escaladeLines } from '../perf/perf-escalade.js';
import { readPerfSettings, type PerfConfig } from '../perf/perf-config.js';
import { estimateRollout, readRollout, renderRolloutCost, rolloutPrice, rolloutWarnings } from '../cost/cost-estimate.js';
import { type Io } from './context.js';

type CorrectionsValues = { classify?: boolean; model?: string; cache?: string; 'cache-sous-causes'?: string; sample?: string; until?: string; since?: string; json?: boolean };

/**
 * `cadence corrections` : la mesure de référence des passes de correction. Les lots et passes viennent des états de `cadence run`
 * des projets du dossier (perf-runs.ts) ; `--until` et `--since` bornent les runs par leur début.
 */
export async function corrections(rest: string[], values: CorrectionsValues, io: Io): Promise<number> {
  return correctionsOf(rest, values, io, (parent) => {
    const plans = readPlans(parent, () => {});
    const states = runsBetween(readRunStates(parent, [...plans.keys()]), values.until, values.since);
    if (plans.size === 0 && states.length === 0) throw new RafError(`corrections : aucun projet ni état de cadence run sous ${parent}`);
    return runsOf(runJournals(states, (project, lot) => plans.get(project)?.find((l) => l.id === lot)));
  });
}

/** La mesure de `cadence corrections` sur les lots et passes que `source` lit dans le dossier (les runs, pour la commande). */
export async function correctionsOf(rest: string[], values: CorrectionsValues, io: Io, source: (parent: string) => ReturnType<typeof runsOf>): Promise<number> {
  if (rest.length > 1) throw new RafError('usage : cadence corrections [dossier] [--classify [--model m]] [--cache fichier] [--cache-sous-causes fichier] [--sample n] [--until date] [--since date] [--json]');
  const parent = resolve(io.cwd, rest[0] ?? '.');
  const sample = values.sample === undefined ? undefined : Number(values.sample);
  if (sample !== undefined && !(Number.isInteger(sample) && sample > 0)) throw new RafError(`--sample invalide : ${values.sample}`);
  if (values.until !== undefined && Number.isNaN(Date.parse(values.until))) throw new RafError(`--until invalide : ${values.until} (une date ISO, ex. 2026-10-10T18:31Z)`);
  if (values.since !== undefined && Number.isNaN(Date.parse(values.since))) throw new RafError(`--since invalide : ${values.since} (une date ISO, ex. 2026-10-10T18:31Z)`);
  const model = values.model ?? 'mistral-small3.2:24b';
  const cacheFile = resolve(io.cwd, values.cache ?? join(parent, '.cadence', 'corrections.json'));
  const data = source(parent);
  const sousFile = resolve(io.cwd, values['cache-sous-causes'] ?? join(parent, '.cadence', 'corrections-sous-causes.json'));
  const cache = readCache(cacheFile);
  // R5 : le cache des sous-causes illisible sort avec le code 1 de la fiche (corrections.json illisible sort avec 2, par `failure`).
  let sousCache: ReturnType<typeof readSousCache>;
  try {
    sousCache = readSousCache(sousFile);
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    io.err(`raf: ${e.message}`);
    return 1;
  }
  if (values.classify) {
    const code = await classify({ passes: data.passes, cache, sousCache, cacheFile, sousFile, model, url: io.env.OLLAMA_HOST ?? 'http://localhost:11434' }, io);
    if (code !== 0) return code;
  }
  if (sample !== undefined) {
    const byKey = new Map(data.passes.map((p) => [p.key, p]));
    // Une passe sans constat (tests rouges) n'a rien à relire : elle ne fait pas partie de l'échantillon.
    for (const key of sampleKeys(data.passes.filter((p) => p.findings.length > 0).map((p) => p.key), sample)) {
      const p = byKey.get(key)!;
      io.out(`## ${key} (${p.project} ${p.lot}) · modèle : ${cache.get(key)?.cause ?? 'non classé'}${cache.get(key)?.manual ? ` · relu : ${cache.get(key)!.manual}` : ''}`);
      for (const f of p.findings) io.out(`- ${f}`);
      for (const c of p.commits) io.out(`  commit : ${c}`);
      io.out('');
    }
    return 0;
  }
  const m = measure(data, cache);
  const bugCode = bugCodeOf(bugCodePasses(data.passes, cache), sousCache);
  const sansCode = testsSansCode(data.passes);
  io.out(values.json
    ? JSON.stringify({ ...m, testsSansCode: sansCode, ...(bugCode ? { bugCode } : {}) }, null, 2)
    : [renderReport(m, bugCode), ...renderTestsSansCode(sansCode)].join('\n'));
  return 0;
}

/**
 * `cadence perf` : le tableau de bord du workflow, sans modèle ni écriture, lu dans les états de `cadence run` et les
 * plans des projets du dossier ; `read` : la lecture du dossier (readPerf ; les tests du calcul lui passent leurs
 * journaux de lot). Une erreur de saisie ou de lecture sort avec le code 1 (un ⚠ imprimé, 0). `--since` y est un jour
 * qui tronque les fenêtres, non l'instant de `corrections --since`.
 */
export function perf(rest: string[], values: { since?: string; json?: boolean }, today: Day, io: Io, read: typeof readPerf = readPerf): number {
  try {
    if (rest.length > 1) throw new RafError('usage : cadence perf [dossier] [--since date] [--json]');
    if (values.since !== undefined && Number.isNaN(Date.parse(values.since))) throw new RafError(`--since invalide : ${values.since} (une date ISO, ex. 2026-10-10T18:31Z)`);
    const parent = resolve(io.cwd, rest[0] ?? '.');
    const result = read(parent, today, values.since, io.err);
    if (values.json) io.out(JSON.stringify(result, null, 2));
    else for (const l of [...renderPerf(result), ...escaladeLines(result.escaladeRuns), ...compactagesLines(result.compactagesRuns)]) io.out(l); // l'escalade vers Fable et les compactages, à la fin
    return 0;
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    io.err(`raf: ${e.message}`);
    return 1;
  }
}

/** `cadence inspect` : l'inspection des runs de `cadence run` du dernier jour de runs (ou de `--jour`), sans modèle ni écriture. */
export function inspect(rest: string[], values: { jour?: string; wave?: string; json?: boolean }, io: Io): number {
  try {
    if (rest.length > 1) throw new RafError('usage : cadence inspect [dossier] [--jour AAAA-MM-JJ] [--json]');
    if (values.wave !== undefined) throw new RafError('inspect : --wave est retiré avec les vagues (L854) ; --jour AAAA-MM-JJ inspecte les runs d\'un jour');
    const result = inspectFolder(resolve(io.cwd, rest[0] ?? '.'), values.jour);
    if (values.json) io.out(JSON.stringify(result, null, 2));
    else for (const l of renderInspection(result)) io.out(l);
    return 0;
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    io.err(`raf: ${e.message}`);
    return 1;
  }
}

/**
 * `cadence cost` : le coût et les tokens d'un déroulé décrit dans un fichier JSON ou YAML, sans modèle ni journal ; le prix vient du déroulé ou
 * de `perf.prices` du cadence.yaml (`--config`, sinon celui du dossier courant). Un fichier illisible, un déroulé mal formé ou un modèle sans prix : code 1.
 */
export function cost(rest: string[], values: { config?: string; json?: boolean }, io: Io): number {
  try {
    if (rest.length !== 1) throw new RafError('usage : cadence cost <déroulé.json|yaml> [--config cadence.yaml] [--json]');
    const file = resolve(io.cwd, rest[0]);
    let raw: unknown;
    try {
      raw = parse(readFileSync(file, 'utf8'));
    } catch (e) {
      throw new RafError(`${file} illisible : ${e instanceof Error ? e.message : String(e)}`);
    }
    const rollout = readRollout(raw);
    const configFile = resolve(io.cwd, values.config ?? 'cadence.yaml');
    const settings: PerfConfig = existsSync(configFile) ? readPerfSettings(configFile) : { prices: null };
    const result = estimateRollout(rollout, rolloutPrice(rollout, settings.prices));
    for (const w of rolloutWarnings(rollout, settings)) io.err(`cost : ${w}`);
    if (values.json) io.out(JSON.stringify({ ...result, ...(settings.currency ? { currency: settings.currency } : {}) }, null, 2));
    else for (const l of renderRolloutCost(result, settings.currency)) io.out(l);
    return 0;
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    io.err(`raf: ${e.message}`);
    return 1;
  }
}
