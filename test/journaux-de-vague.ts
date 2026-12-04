// L854 (retrait des vagues R5) : `cadence perf` et `cadence corrections` ne lisent plus les journaux de vague, mais les états de `cadence run`. Le calcul
// (computePerf, measure) reste indépendant de la source : ses tests montent leurs lots dans l'ancien format de journal de vague, que ce lecteur de
// fixtures (l'ancien readJournals de src/corrections/corrections.ts, déplacé tel quel) change en journaux de lot. Il n'est lu par aucun code de src/.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isReview, type Journal, type JournalPass, runsOf, type StepUsage } from '../src/corrections/corrections.js';
import { decisionsOf } from '../src/perf/perf-constats.js';
import { run } from '../src/cli.js';
import { type Io, parseCli } from '../src/cli/context.js';
import { correctionsOf, perf } from '../src/cli/stats-commands.js';
import { toDay } from '../src/dates.js';
import { perfOfJournals } from '../src/perf/perf-read.js';
import { RafError } from '../src/plan/plan.js';
import { LOCAL_PRECHECK_UNREADABLE, PRECHECK_UNREADABLE } from './etat-de-vague.js';

interface RawStep {
  n: number;
  kind: string;
  status: string;
  report?: string;
  constats?: unknown; // étape `probe` : textes des constats envoyés en correction
  constatsRevue?: unknown; // étape de revue (L638)
  commits?: string[];
  ended?: string;
  started?: string;
  model?: unknown;
  tokens?: { counted?: unknown; input?: unknown; cacheWrite?: unknown; cacheRead?: unknown; output?: unknown };
}


function readJson(file: string): any {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Les textes des constats d'un rapport de revue (champ `structured`, sinon le JSON de `result`). */
function findingsOf(report: any): string[] {
  let body = report?.structured;
  if (!body && typeof report?.result === 'string') {
    try {
      body = JSON.parse(report.result);
    } catch {
      body = null;
    }
  }
  const list = Array.isArray(body?.constats) ? body.constats : [];
  return list.map((c: any) => (typeof c === 'string' ? c : c?.texte)).filter((t: unknown): t is string => typeof t === 'string' && t.length > 0);
}


const USAGE_KEYS = ['input', 'cacheWrite', 'cacheRead', 'output'] as const;
/** Les quatre compteurs d'une étape quand ce sont tous des nombres. */
function usageOf(tokens: RawStep['tokens']): StepUsage | undefined {
  if (!tokens || !USAGE_KEYS.every((k) => typeof tokens[k] === 'number')) return undefined;
  return { input: tokens.input as number, cacheWrite: tokens.cacheWrite as number, cacheRead: tokens.cacheRead as number, output: tokens.output as number };
}


/**
 * Lit TOUS les journaux de vague `<runs>/<vague>/<projet>--<lot>.json` lisibles (seuls un journal sans `steps` lisible ou, sous `until` ou `since`, une vague sans date de création lisible sont écartés) : c'est la lecture que partagent `readRuns` et `cadence perf` (L225), le filtre « session implement aboutie » n'est pas ici mais dans leurs prédicats (`implemented`). Chaque pas `fix` abouti est une passe, rattachée aux constats de la dernière revue qui la précède.
 * `until` : date ISO, ne lit que les vagues créées jusque-là et, dans chacune, les étapes terminées (`ended`) jusque-là ; une vague ou une étape sans date lisible est écartée. `since` : date ISO, ne garde que les vagues créées strictement après.
 */
/**
 * Verdict du contrôle préalable d'un journal : `precheckVerdict` (L288) ; pour un journal d'avant, relu de ce qu'il garde : le lot
 * rendu « livrable déjà présent » est un « oui », celui qui porte le constat du précheck (`precheck`) un « partiel », tout autre
 * lot dont l'étape precheck a abouti un « non ». Sans étape precheck aboutie, aucun verdict ; de même pour un journal qui garde l'avertissement
 * d'un rapport illisible (L293) : sans verdict lisible, le lot n'est pas un « non ».
 */
function precheckVerdictOf(rec: Record<string, any>, steps: RawStep[]): 'oui' | 'partiel' | 'non' | undefined {
  if (rec.precheckVerdict === 'oui' || rec.precheckVerdict === 'partiel' || rec.precheckVerdict === 'non') return rec.precheckVerdict;
  if (!steps.some((s) => s.kind === 'precheck' && s.status === 'ok')) return undefined;
  if (Array.isArray(rec.warnings) && rec.warnings.some((w) => typeof w === 'string' && w.startsWith(PRECHECK_UNREADABLE))) return undefined;
  if (typeof rec.outcome === 'string' && rec.outcome.startsWith('livrable déjà présent')) return 'oui';
  return typeof rec.precheck === 'string' && rec.precheck !== '' ? 'partiel' : 'non';
}

export function journauxDeVague(runsDir: string, until?: string, since?: string): Journal[] {
  const journals: Journal[] = [];
  if (!existsSync(runsDir)) return journals;
  const limit = until === undefined ? Infinity : Date.parse(until);
  const from = since === undefined ? undefined : Date.parse(since);
  // Sous `until`, une étape compte si elle est terminée avant la date ; sans date de fin lisible, elle est écartée.
  const inTime = (s: RawStep) => until === undefined || Date.parse(s.ended ?? '') <= limit;
  for (const wave of readdirSync(runsDir).sort()) {
    const waveDir = join(runsDir, wave);
    if (!statSync(waveDir).isDirectory()) continue;
    const waveJson = readJson(join(waveDir, 'wave.json'));
    // Les vagues nommées à la main (ol-gains-1) n'ont pas d'horodatage dans leur nom : on lit `created` dans wave.json.
    const created = Date.parse(waveJson?.created);
    if (until !== undefined && !(created <= limit)) continue;
    // `since` est strict : une vague créée pile à la borne reste dans l'avant de `until` (inclusif), les deux mesures ne se recouvrent jamais ; sans date de création lisible, la vague est dans aucune.
    if (from !== undefined && !(created > from)) continue;
    const journalReadable = waveJson !== null && typeof waveJson === 'object';
    const journalCreated = Number.isNaN(created) ? undefined : (waveJson.created as string);
    for (const file of readdirSync(waveDir).sort()) {
      if (!file.endsWith('.json') || file === 'wave.json') continue;
      const rec = readJson(join(waveDir, file));
      if (!rec || !Array.isArray(rec.steps)) continue;
      const steps = (rec.steps as RawStep[]).filter((s) => s && typeof s === 'object');
      const done = (s: RawStep) => s.status === 'ok' && inTime(s);
      const name = basename(file, '.json');
      const fixSteps = steps.filter((s) => s.kind === 'fix' && done(s));
      const passes = fixSteps.map((fix): JournalPass => {
        const review = [...steps].reverse().find((s) => s.n < fix.n && ((isReview(s.kind) && s.report) || (s.kind === 'probe' && Array.isArray(s.constats) && s.constats.length > 0)));
        // La revue (ou la sonde, L497, qui porte ses constats dans son étape) qui précède. Une passe fix entre elle et celle-ci a déjà traité ces constats : cette passe-ci (tests rouges) n'en a pas.
        const findings = !review || fixSteps.some((f) => f.n > review.n && f.n < fix.n) ? [] : review.kind === 'probe' ? (review.constats as unknown[]).filter((t): t is string => typeof t === 'string') : review.report ? findingsOf(readJson(join(waveDir, name, review.report))) : [];
        return { key: `${wave}/${name}/${fix.n}`, project: rec.project, lot: rec.lot, visible: !!rec.visible, findings, commits: fix.commits ?? [], ...(fix.ended ? { fixEnded: fix.ended } : {}), ...(findings.length > 0 && review && review.kind !== 'probe' ? { reviewKind: review.kind } : {}) };
      });
      const precheck = precheckVerdictOf(rec, steps);
      const esc = rec.escalation;
      const escalation = esc && typeof esc === 'object' && typeof esc.model === 'string' ? { model: esc.model, issue: esc.issue === 'conforme' || esc.issue === 'rendu' || esc.issue === 'non jouée' || esc.issue === 'échec' ? (esc.issue as 'conforme' | 'rendu' | 'non jouée' | 'échec') : null } : undefined;
      journals.push({
        wave,
        ...(journalCreated ? { journalCreated } : {}),
        journalReadable,
        decisions: decisionsOf(steps),
        project: rec.project,
        lot: rec.lot,
        visible: !!rec.visible,
        small: !!rec.small,
        status: String(rec.status),
        ...(typeof rec.budget === 'number' ? { budget: rec.budget } : {}),
        ...(typeof rec.escalationReserve === 'number' ? { escalationReserve: rec.escalationReserve } : {}),
        ...(precheck ? { precheck } : {}),
        ...(escalation ? { escalation } : {}),
        ...(Array.isArray(rec.instables) && (rec.instables as unknown[]).some((t) => typeof t === 'string') ? { instables: (rec.instables as unknown[]).filter((t): t is string => typeof t === 'string') } : {}),
        ...(Array.isArray(rec.warnings) && (rec.warnings as unknown[]).some((w) => typeof w === 'string' && w.startsWith(LOCAL_PRECHECK_UNREADABLE)) ? { localUnreadable: true as const } : {}),
        steps: steps.map((s) => {
          const usage = usageOf(s.tokens);
          return { n: s.n, kind: s.kind, status: s.status, ...(typeof s.model === 'string' ? { model: s.model } : {}), ...(s.started ? { started: s.started } : {}), ...(s.ended ? { ended: s.ended } : {}), ...(typeof s.tokens?.counted === 'number' ? { counted: s.tokens.counted } : {}), ...(usage ? { usage } : {}) };
        }),
        implemented: steps.some((s) => s.kind === 'implement' && done(s)),
        passes,
      });
    }
  }
  return journals;
}


/** Les lots et passes des journaux de vague de fixture (l'ancien readRuns). */
export const runsDeVague = (runsDir: string, until?: string, since?: string) => runsOf(journauxDeVague(runsDir, until, since));

/**
 * `run` de la CLI, sauf `cadence perf` et `cadence corrections`, qui lisent leurs lots dans les journaux de vague de fixture de `<dossier>/.cadence/runs`
 * au lieu des états de `cadence run` : le reste de la commande (options, grille, caches, plans, livraisons, rendu, codes de sortie) est celui de la CLI.
 */
export async function runVague(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseCli(argv);
  const [command, ...rest] = positionals;
  const runsOfDir = (parent: string) => join(parent, '.cadence', 'runs');
  const today = io.env.RAF_TODAY ?? toDay(io.now());
  try {
    if (command === 'perf') {
      return perf(rest, values, today, io, (parent, t, since, warn) => perfOfJournals(parent, t, since, warn, () => {
        if (!existsSync(runsOfDir(parent))) throw new RafError(`perf : aucun journal de vague dans ${runsOfDir(parent)}`);
        return { states: [], journals: journauxDeVague(runsOfDir(parent)) };
      }));
    }
    if (command === 'corrections') {
      return await correctionsOf(rest, values, io, (parent) => {
        if (!existsSync(runsOfDir(parent))) throw new RafError(`corrections : aucun journal de vague dans ${runsOfDir(parent)}`);
        return runsDeVague(runsOfDir(parent), values.until, values.since);
      });
    }
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    io.err(`raf: ${e.message}`);
    return 2;
  }
  return run(argv, io);
}
