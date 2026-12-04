// L795 (issue #69), L854 : `cadence perf`, `cadence corrections` et `cadence inspect` lisent les fichiers d'état de `cadence run`
// (`<dossier du dépôt>/.cadence-run/<dépôt>-<id>.json`, v2/src/run/run.ts) ; les journaux de vague ne sont plus lus (retrait des vagues R5).
// Les runs d'un même lot font un seul journal de lot.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Journal, JournalPass, JournalStep } from './corrections.js';
import type { PriceGrid } from './perf-config.js';
import type { Lot } from './plan.js';

/** Ce que perf lit d'un état de run (sous-ensemble de `Etat`, v2/src/run/run.ts). */
interface RunState {
  id: string;
  repo: string;
  lot?: string;
  etat: string;
  /** Le détail de la fin (motif d'un refus d'intégration…), lu par `cadence inspect`. */
  detail?: string;
  debut: string;
  cout_usd?: number;
  modele?: string;
  correction_revue?: boolean;
  /** La revue non conforme du plan au lancement d'un run de correction (L726) : son verdict est le constat de la passe `revue`. */
  revue?: { verdict?: string };
  /** Chaque correction après porte rouge ; `commits` : ce que ses sessions ont commité (L842), absent d'une correction d'avant. */
  corrections?: { commits?: unknown }[];
  passes?: { quoi?: string; modele?: string; raison?: string }[];
  modele_raison?: string;
  /** Chaque porte jouée, son issue et sa durée (L838), lues par `cadence inspect`. */
  portes?: { ok: boolean; duree_s: number }[];
  lot_visible?: boolean;
  /** L971 : l'escalade vers Fable refusée au plafond de coût du lot ; `au_lancement` : aucune session lancée. */
  plafond?: { au_lancement?: boolean };
  /** L1057 : refusé au lancement pour un environnement périmé, aucune session lancée. */
  perime_au_lancement?: boolean;
  clos?: { date?: string };
  /** Fin du run : la date de dernière écriture du fichier (le run écrit son état final en dernier, `sauver` de `fin`) ; absente pour un run clos, que --clore a réécrit plus tard. */
  fin?: string;
}
export type ProjectRun = RunState & { project: string };
/** Une étape de journal qui porte son coût déjà chiffré (`cout_usd` d'un run) : `stepEuros` le prend tel quel, sans la grille. */
type CostedStep = JournalStep & { amount?: number };

/** Le journal de lot d'un lot fait par run porte ce nom de vague. */
const RUN_WAVE = 'cadence-run';
/** Préfixe de la clé d'une passe lue dans un état de run (`run:<id>/revue`, `run:<id>/porte-N`) : la clé du cache de classement (corrections.json). */
const RUN_PASS = 'run:';

/** Un run fini : intégré, ou rendu au lead (porte rouge, conflit, sans commit…), ou en échec. Un run en cours, en attente d'une réponse ou du quota ne compte pas encore. */
const STATUS: Record<string, string> = {
  integre: 'ready',
  'porte-rouge': 'handed-back',
  'sans-commit': 'handed-back',
  conflit: 'handed-back',
  'sans-porte': 'handed-back',
  'refus-integration': 'handed-back',
  'environnement-perime': 'handed-back',
  'plafond-cout': 'handed-back',
  echec: 'failed',
};
/** Les fins où la session a commité un travail (la porte l'a jugé, ou l'intégration l'a tenté) : l'équivalent d'une étape implement aboutie. */
const IMPLEMENTED = new Set(['integre', 'porte-rouge', 'conflit', 'sans-porte', 'refus-integration', 'environnement-perime']);

const statusOf = (s: RunState): string | null => STATUS[s.etat] ?? (s.clos ? 'handed-back' : null);

/** Les dossiers `.cadence-run` où les runs des projets de `parent` écrivent leur état : celui du dossier parent de chaque dépôt (`dossierRuns`, run.ts). */
function runDirs(parent: string, projects: string[]): string[] {
  return [...new Set([join(parent, '.cadence-run'), ...projects.map((p) => join(dirname(join(parent, p)), '.cadence-run'))])].filter((d) => existsSync(d));
}

/** Un état de run lisible, ou null (JSON illisible, champs attendus absents). */
function readState(path: string): RunState | null {
  let s: RunState;
  try {
    s = JSON.parse(readFileSync(path, 'utf8')) as RunState;
  } catch {
    return null;
  }
  const ok = !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.repo === 'string' && typeof s.etat === 'string' && typeof s.debut === 'string';
  return ok && !Number.isNaN(Date.parse(s.debut)) ? s : null;
}

/** Le projet (chemin relatif à `parent`, séparateurs « / ») du dépôt d'un run, ou null hors du dossier. */
function projectOf(parent: string, repo: string): string | null {
  const rel = relative(parent, repo);
  return isAbsolute(repo) && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : null;
}

/** Les états de run lisibles des projets de `parent`, chacun avec son projet ; un état illisible ou d'un dépôt hors des projets est sauté. */
export function readRunStates(parent: string, projects: string[]): ProjectRun[] {
  const known = new Set(projects);
  return runDirs(parent, projects).flatMap((dir) => readdirSync(dir).sort().filter((f) => f.endsWith('.json')).flatMap((file): ProjectRun[] => {
    const path = join(dir, file);
    const s = readState(path);
    const project = s && projectOf(parent, s.repo);
    if (!s || project === null || !known.has(project)) return [];
    return [{ ...s, project, ...(s.clos ? {} : { fin: statSync(path).mtime.toISOString() }) }];
  }));
}

/**
 * Les runs bornés de `cadence corrections` (L854) : `until` garde les runs commencés et finis jusque-là, pour une mesure que ni les runs suivants ni un run
 * en cours ne changent — un run clos (`--clore`, sans `fin`) finit à sa clôture, comme pour `cadence inspect` ; sans fin ni clôture lisible, il est écarté
 * sous `until` ; `since` garde les runs commencés strictement après.
 */
export function runsBetween(states: ProjectRun[], until?: string, since?: string): ProjectRun[] {
  const limit = until === undefined ? Infinity : Date.parse(until);
  const from = since === undefined ? -Infinity : Date.parse(since);
  return states.filter((s) => Date.parse(s.debut) > from && (until === undefined || (Date.parse(s.debut) <= limit && Date.parse(s.fin ?? s.clos?.date ?? '') <= limit)));
}

/** Un journal de lot fait par `cadence run` (`runJournals`) : il ne porte ni budget, ni précheck, ni escalade, ni tests instables, ni décision de revue. */
export const isRunJournal = (j: Pick<Journal, 'wave'>): boolean => j.wave === RUN_WAVE;

/** Le dernier état de run de chaque lot du dépôt `repo` (`<dossier du dépôt>/.cadence-run`, comme run.ts) ; `fini` : intégré, rendu ou en échec (revue L931). */
export function lastRunByLot(repo: string): Map<string, { id: string; etat: string; fini: boolean }> {
  const dir = join(dirname(repo), '.cadence-run');
  const out = new Map<string, { id: string; etat: string; fini: boolean; debut: string }>();
  if (!existsSync(dir)) return out;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const s = readState(join(dir, file));
    if (!s?.lot || resolve(s.repo) !== resolve(repo)) continue;
    const prev = out.get(s.lot);
    if (!prev || s.debut >= prev.debut) out.set(s.lot, { id: s.id, etat: s.etat, fini: statusOf(s) !== null, debut: s.debut });
  }
  return out;
}

/** Le lot du plan qu'un run cite, pour sa visibilité et sa revue d'ergonomie. */
type PlanLot = Pick<Lot, 'id'> & Partial<Pick<Lot, 'visible' | 'ux'>>;

/** Une étape `run` : début, fin, coût rapporté par Claude Code, modèle de la dernière session. */
const runStep = (s: RunState, n: number): CostedStep => ({
  n,
  kind: 'run',
  status: 'ok',
  model: s.passes?.at(-1)?.modele ?? s.modele ?? 'opus',
  started: s.debut,
  ...(s.fin ? { ended: s.fin } : {}),
  ...(typeof s.cout_usd === 'number' && Number.isFinite(s.cout_usd) ? { amount: s.cout_usd } : {}),
});

/**
 * Les passes de correction d'un run : une par run de correction après revue (`correction_revue`), dont le constat est le verdict de la revue non conforme
 * (L854 : il se classe par cause comme un constat de revue, et nourrit le goulot), et une par porte rouge rendue à la session (`corrections`), sans constat
 * (des tests rouges, comme la passe fix d'une porte rouge des vagues).
 */
function runPasses(s: RunState, project: string, lot: string, visible: boolean): JournalPass[] {
  const pass = (k: string, findings: string[] = [], commits: string[] = []): JournalPass => ({ key: `${RUN_PASS}${s.id}/${k}`, project, lot, visible, findings, commits, ...(s.fin ? { fixEnded: s.fin } : {}), ...(findings.length ? { reviewKind: 'review' } : {}) });
  // L1019 : les commits d'une correction de porte sont ceux que L842 compte ; sans compte (correction d'avant L842), la passe est non mesurée, jamais « sans commit »
  const gate = (c: { commits?: unknown }, i: number): JournalPass => (typeof c?.commits === 'number' ? pass(`porte-${i + 1}`, [], c.commits > 0 ? [`${c.commits} commit(s) de la correction (L842)`] : []) : { ...pass(`porte-${i + 1}`), nonMesure: true });
  const gates = Array.isArray(s.corrections) ? s.corrections.map(gate) : [];
  const verdict = typeof s.revue?.verdict === 'string' && s.revue.verdict.trim() ? [s.revue.verdict.trim()] : [];
  return [...(s.correction_revue ? [pass('revue', verdict)] : []), ...gates];
}

/**
 * Le journal de lot des runs finis d'un même lot : une étape `run` par run et les passes de correction que le run connaît — le plan ne garde
 * que la dernière revue. Sans run fini : null.
 */
function runJournal(project: string, lot: string, states: RunState[], planLot?: PlanLot): Journal | null {
  const runs = states.filter((s) => statusOf(s) !== null).sort((a, b) => a.debut.localeCompare(b.debut));
  if (runs.length === 0) return null;
  const steps: JournalStep[] = runs.map((s, i) => runStep(s, i + 1));
  const visible = !!planLot?.visible || runs.some((s) => s.lot_visible === true);
  // La revue d'ergonomie d'un lot fait par run est un `raf ux` hors du run : le plan en garde le verdict, qui compte une session ux.
  if (visible && planLot?.ux) steps.push({ n: steps.length + 1, kind: 'ux', status: 'ok' });
  return {
    wave: RUN_WAVE, waveCreated: runs[0].debut, waveReadable: true, decisions: [], project, lot, visible, small: false,
    status: statusOf(runs.at(-1)!)!, steps, implemented: runs.some((s) => (IMPLEMENTED.has(s.etat) && !s.perime_au_lancement) || (s.etat === 'plafond-cout' && !s.plafond?.au_lancement)), passes: runs.flatMap((s) => runPasses(s, project, lot, visible)),
  };
}

/** Les journaux de lot des runs finis, un par lot ; `planLots` donne le lot du plan (visibilité, revue d'ergonomie). */
export function runJournals(states: ProjectRun[], planLots: (project: string, lot: string) => PlanLot | undefined): Journal[] {
  const byLot = new Map<string, ProjectRun[]>();
  for (const s of states.filter((x) => x.lot)) byLot.set(`${s.project}\0${s.lot}`, [...(byLot.get(`${s.project}\0${s.lot}`) ?? []), s]);
  return [...byLot].flatMap(([key, runs]) => {
    const [project, lot] = key.split('\0');
    const j = runJournal(project, lot, runs, planLots(project, lot));
    return j ? [j] : [];
  });
}

/** Sans grille de prix, un lot ne se chiffre que si chaque étape porte son montant (les runs) ou ne compte rien ; avec une grille, toujours. */
export const costedWithoutGrid = (prices: PriceGrid | null, steps: CostedStep[]): boolean =>
  prices !== null || steps.every((x) => x.amount !== undefined || (x.usage === undefined && x.counted === undefined));

/** Les avertissements du coût : sans grille, coût n/d (sauf les lots faits par run seulement, qui ont leur `cout_usd`) ; coût en dollars sous une grille d'une autre monnaie. */
export function costWarnings(states: RunState[], prices: PriceGrid | null, currency?: string): string[] {
  if (!prices) return [states.length === 0 ? 'perf : aucune grille de prix (cadence.yaml perf.prices), coût n/d' : 'perf : aucune grille de prix (cadence.yaml perf.prices), coût n/d sauf pour les lots faits par cadence run seulement (cout_usd)'];
  const dollars = states.some((s) => typeof s.cout_usd === 'number' && s.cout_usd > 0);
  return currency && dollars && !/^(\$|US\$|USD)$/i.test(currency) ? [`perf : le coût d'un run est en dollars (cout_usd de Claude Code), la grille en ${currency} : coût par lot livré mêlé`] : [];
}
