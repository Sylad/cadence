// Lecture du dossier pour `cadence inspect` : les états de `cadence run` des projets
// du dossier, le dernier jour de runs (ou celui nommé) et les lots des plans.
import { execFileSync } from 'node:child_process';
import { basename, relative, sep } from 'node:path';
import { isDay } from '../dates.js';
import { inspectRuns, parseRetakes, runDays, tourSummary, type Inspection, type PlanLot, type Retake } from './inspect.js';
import { readRunStates } from '../perf/perf-runs.js';
import { planLoader } from '../plan/plan-config.js';
import { findProjects, isProject } from '../lead/lead.js';
import { RafError } from '../plan/plan.js';

/**
 * Les projets du dossier (nom tel que le journal le cite, dossier). Lancé depuis un projet : aucun sous-dossier n'est
 * un projet, le dossier l'est lui-même, comme pour `lead tour`.
 */
function projectsOf(parent: string): Array<{ name: string; dir: string }> {
  const dirs = findProjects(parent, 2);
  return (dirs.length === 0 && isProject(parent) ? [parent] : dirs)
    .map((dir) => ({ dir, name: dir === parent ? basename(parent) : relative(parent, dir).split(sep).join('/') }));
}

/** Les lots des plans du dossier ; un plan illisible n'ôte rien au reste (la proposition le saura moins bien). */
function planLotsOf(projects: Array<{ name: string; dir: string }>): PlanLot[] {
  const out: PlanLot[] = [];
  for (const { name, dir } of projects) {
    try {
      for (const l of planLoader(dir)().lots())
        out.push({ project: name, id: l.id, title: l.title, status: l.status, ...(l.finished ? { finished: l.finished } : {}) });
    } catch {
      // plan illisible : ses lots ne comptent pas parmi ceux qui traitent une cause
    }
  }
  return out;
}

/**
 * Les reprises à la main du lead, lues dans le git de chaque projet (commits « correctif du lead », « rebase du lead »)
 * ; un dossier sans git, ou un git qui refuse, n'en donne aucune.
 */
function retakesOf(projects: Array<{ name: string; dir: string }>): Retake[] {
  return projects.flatMap(({ name, dir }) => {
    try {
      return parseRetakes(execFileSync('git', ['log', '--format=%aI %s', '--grep=correctif du lead', '--grep=rebase du lead'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), name);
    } catch {
      return [];
    }
  });
}

/** L'inspection des runs du jour `day` (AAAA-MM-JJ), ou du dernier jour où des runs ont fini. */
export function inspectFolder(parent: string, day?: string): Inspection {
  if (day !== undefined && !isDay(day)) throw new RafError(`inspect : --jour invalide : ${day} (AAAA-MM-JJ)`);
  const projects = projectsOf(parent);
  // Lancé depuis le projet lui-même, ses runs ont le projet « » (chemin relatif vide) : ils prennent son nom, celui de son plan.
  const states = readRunStates(parent, projects.map((p) => (p.dir === parent ? '' : p.name)))
    .map((s) => (s.project === '' ? { ...s, project: basename(parent) } : s));
  const days = runDays(states);
  if (days.length === 0) throw new RafError(`inspect : aucun run fini de cadence run sous ${parent}`);
  const name = day ?? days[0]!;
  if (!days.includes(name)) throw new RafError(`inspect : aucun run fini le ${name} sous ${parent}`);
  return inspectRuns(states, name, planLotsOf(projects), retakesOf(projects));
}

/** La ligne du tour du lead : la première récidive du dernier jour de runs ; vide sans
 * récidive, sans run fini ou sur une lecture qui échoue (le tour ne change pas). */
export function tourInspectLines(parent: string): string[] {
  try {
    const line = tourSummary(inspectFolder(parent));
    return line ? [line] : [];
  } catch {
    return [];
  }
}
