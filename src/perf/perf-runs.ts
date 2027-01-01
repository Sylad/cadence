// Issue #69 : `cadence perf`, `cadence corrections` et `cadence inspect` lisent les fichiers d'état de `cadence run`
// (`<dossier du dépôt>/.cadence-run/<dépôt>-<id>.json`, v2/src/run/run.ts).
// Les runs d'un même lot font un seul journal de lot.
import type { Compactages } from '../../scripts/compactages-run.mjs';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { Journal, JournalPass, JournalStep } from '../corrections/corrections.js';
import type { PriceGrid } from './perf-config.js';
import type { Lot } from '../plan/plan.js';
import { realPath } from '../registre/registry.js';
import { dossiersDesRuns, lecteurPrincipal, runsDuDepot } from '../../scripts/runs-du-lot.mjs';
import { lotsJoues } from '../../scripts/fournee-run.mjs';

/** Ce que perf lit d'un état de run (sous-ensemble de `Etat`, v2/src/run/run.ts). */
interface RunState {
  id: string;
  repo: string;
  lot?: string;
  etat: string;
  /** Le détail de la fin (motif d'un refus d'intégration…), lu par `cadence inspect`. */
  detail?: string;
  debut: string;
  /** L1346 : les lots d'une fournée, porteur en premier, et ceux qu'aucun commit du run fini ne cite (scripts/fournee-run.mjs). */
  lots?: string[];
  lots_sans_commit?: string[] | null;
  cout_usd?: number;
  modele?: string;
  correction_revue?: boolean;
  /** La revue non conforme du plan au lancement d'un run de correction : son verdict est le constat de la passe `revue`. */
  revue?: { verdict?: string };
  /** Chaque correction après porte rouge ; `commits` : ce que ses sessions ont commité, absent d'une correction plus ancienne que ce compte. */
  corrections?: { commits?: unknown }[];
  /** Chaque session jouée ; `jetons` (L820) : ses compteurs et la part de ses agents de revue, absents d'une session sans result ou d'un état plus ancien. */
  passes?: { quoi?: string; modele?: string; raison?: string; jetons?: RunTokens }[];
  modele_raison?: string;
  /** Chaque porte jouée, son issue, sa durée et l'heure ISO de son verdict (L1274, absente avant la 3.6.0), lues par `cadence inspect`. */
  portes?: { ok: boolean; duree_s: number; fin?: string }[];
  lot_visible?: boolean;
  /** L'escalade vers Fable refusée au plafond de coût du lot ; `au_lancement` : aucune session lancée. */
  plafond?: { au_lancement?: boolean };
  /** Refusé au lancement pour un environnement périmé, aucune session lancée. */
  perime_au_lancement?: boolean;
  /** Refusé au lancement : npm ci interrompu (L1061), connexion de Claude Code perdue (L922) — aucune session lancée, ni worktree ni branche. */
  interrompu_au_lancement?: boolean;
  connexion_au_lancement?: boolean;
  /** Vrai pendant la vérification du lancement ; resté dans l'état, le processus y a été tué, avant toute session (L1061). */
  lancement?: boolean;
  /** `abandon` : la raison d'un run clos sans avoir fini (`--clore --abandon`, L1188). */
  clos?: { date?: string; abandon?: string };
  /** Le mode de l'aiguillage, les pièces à lire en entier (chemins absolus) et leur taille en octets au lancement (L1276 ; absente d'un état plus ancien,
   * null : fichier disparu), lus par `cadence inspect` ; `worktree` : celui du run, retiré après l'intégration. */
  mode?: string;
  pieces?: string[];
  pieces_octets?: Record<string, number | null>;
  worktree?: string;
  /** L1304 : les compactages du run, notés à sa fin (scripts/compactages-run.mjs) ; absents : non mesurés. */
  compactages?: Compactages;
  /** La branche du run (L1094 : celle d'un run fini sans intégration, à revoir puis intégrer). */
  branche?: string;
  /**
   * Fin du run : la date de dernière écriture du fichier (le run écrit son état final en dernier, `sauver` de `fin`) ;
   * absente pour un run clos, que --clore a réécrit plus tard.
   */
  fin?: string;
  /** Les étapes du run (`noterEtape`, scripts/etapes-du-run.mjs) ; la dernière « fin » date la fin écrite par le run lui-même (L1231). */
  etapes?: { nom?: unknown; depuis?: unknown }[];
  /** Le sha de la cible après l'intégration d'un run intégré (v2/src/run/run.ts). */
  integre?: string;
}
/** Les jetons d'une session de run, tels que `scripts/jetons-session.mjs` les lit du result de la session. */
interface RunTokens { entree?: unknown; ecriture_cache?: unknown; lecture_cache?: unknown; sortie?: unknown; revue?: unknown }
export type ProjectRun = RunState & { project: string };
/** Une étape de journal qui porte son coût déjà chiffré (`cout_usd` d'un run) : `stepEuros` le prend tel quel, sans la grille. */
type CostedStep = JournalStep & { amount?: number };

/** Le nom (`Journal.wave`) du journal d'un lot fait par cadence run. */
const RUN_JOURNAL = 'cadence-run';
/** Préfixe de la clé d'une passe lue dans un état de run (`run:<id>/revue`, `run:<id>/porte-N`) : la clé du cache de classement (corrections.json). */
const RUN_PASS = 'run:';

/**
 * Un run fini : intégré, ou rendu au lead (porte rouge, conflit, sans commit…), ou en échec. Un run en cours, en
 * attente d'une réponse ou du quota ne compte pas encore.
 */
const STATUS: Record<string, string> = {
  integre: 'ready',
  'porte-rouge': 'handed-back',
  'sans-commit': 'handed-back',
  conflit: 'handed-back',
  'sans-porte': 'handed-back',
  'refus-integration': 'handed-back',
  'environnement-perime': 'handed-back',
  'plafond-cout': 'handed-back',
  connexion: 'handed-back',
  'contrat-incomplet': 'handed-back',
  echec: 'failed',
};
/** Les fins où la session a commité un travail (la porte l'a jugé, ou l'intégration l'a tenté) : l'équivalent d'une étape implement aboutie. */
const IMPLEMENTED = new Set(['integre', 'porte-rouge', 'conflit', 'sans-porte', 'refus-integration', 'environnement-perime', 'contrat-incomplet']);

/** Un run abandonné (L1188) n'a rien rendu au lead : comme avant sa clôture (en-cours, attente, quota), il ne compte pas. */
const statusOf = (s: RunState): string | null => STATUS[s.etat] ?? (s.clos && !s.clos.abandon ? 'handed-back' : null);

/** Les dossiers `.cadence-run` où les runs des projets de `parent` écrivent leur état : celui du dossier parent de chaque dépôt (`dossierRuns`, run.ts) et de ses worktrees (L1139). */
function runDirs(parent: string, projects: string[]): string[] {
  return [...new Set([join(parent, '.cadence-run'), ...projects.flatMap((p) => dossiersDesRuns(join(parent, p)))].filter((d) => existsSync(d)).map(realPath))];
}

/** Un état de run lisible, ou null (JSON illisible, champs attendus absents). */
function readState(path: string): RunState | null {
  let s: RunState;
  try {
    s = JSON.parse(readFileSync(path, 'utf8')) as RunState;
  } catch {
    return null;
  }
  return validState(s);
}

/** L'état de run `s` s'il porte ce que perf lit (id, dépôt, état, début daté), sinon null. */
function validState(raw: unknown): RunState | null {
  const s = raw as RunState;
  const ok = !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.repo === 'string' && typeof s.etat === 'string' && typeof s.debut === 'string';
  return ok && !Number.isNaN(Date.parse(s.debut)) ? s : null;
}

/** Le projet (chemin relatif à `parent`, séparateurs « / ») du dépôt d'un run, ou null hors du dossier. */
function projectOf(parent: string, repo: string): string | null {
  const rel = relative(parent, repo);
  return isAbsolute(repo) && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : null;
}

/**
 * Les états de run lisibles des projets de `parent`, chacun avec son projet ; un état illisible ou d'un dépôt hors des projets est sauté.
 * Un même run (son id) lu dans deux fichiers (une copie de l'état) compte une fois : le fichier écrit en dernier, qui porte sa fin (L820).
 */
export function readRunStates(parent: string, projects: string[]): ProjectRun[] {
  const known = new Set(projects), principal = lecteurPrincipal();
  const byId = new Map<string, { run: ProjectRun; written: number }>();
  for (const dir of runDirs(parent, projects)) for (const file of readdirSync(dir).sort().filter((f) => f.endsWith('.json'))) {
    const path = join(dir, file);
    const s = readState(path);
    // L1139 : le projet du dépôt principal ; le dossier de lancement seulement quand c'est lui le projet demandé
    const project = s && [projectOf(realPath(parent), principal(s) ?? s.repo), projectOf(parent, s.repo)].find((p) => p !== null && known.has(p));
    if (!s || typeof project !== 'string') continue;
    const written = statSync(path).mtimeMs;
    if ((byId.get(s.id)?.written ?? -Infinity) >= written) continue;
    byId.set(s.id, { run: { ...s, project, ...(s.clos ? {} : { fin: new Date(written).toISOString() }) }, written });
  }
  return [...byId.values()].map((x) => x.run);
}

/**
 * Les runs bornés de `cadence corrections` : `until` garde les runs commencés et finis jusque-là, pour une mesure que ni les runs suivants ni un run
 * en cours ne changent — un run clos (`--clore`, sans `fin`) finit à sa clôture, ou à sa fin écrite s'il a fini sans intégration (`finDuRun`, comme pour `cadence inspect`) ; sans fin ni clôture lisible, il est écarté
 * sous `until` ; `since` garde les runs commencés strictement après.
 */
export function runsBetween(states: ProjectRun[], until?: string, since?: string): ProjectRun[] {
  const limit = until === undefined ? Infinity : Date.parse(until);
  const from = since === undefined ? -Infinity : Date.parse(since);
  return states.filter((s) => Date.parse(s.debut) > from
    && (until === undefined || (Date.parse(s.debut) <= limit && Date.parse(finDuRun(s) ?? '') <= limit)));
}

/** Un journal de lot fait par `cadence run` (`runJournals`) : il ne porte ni budget, ni précheck, ni escalade, ni tests instables, ni décision de revue. */
export const isRunJournal = (j: Pick<Journal, 'wave'>): boolean => j.wave === RUN_JOURNAL;

/**
 * Un lot fait par run dont au moins un run n'a pas de jetons lisibles (session sans result, état d'avant L820) : ses jetons sont n/d, pas la somme
 * des autres runs, qui le ferait passer pour un lot plus léger (revue L820).
 */
export const runTokensPartial = (j: Pick<Journal, 'wave' | 'steps'>): boolean =>
  isRunJournal(j) && j.steps.some((x) => x.kind === 'run' && x.counted === undefined);

/** Le dernier run d'un lot, lu par `cadence suivant` (L1094). */
export interface LastRun {
  id: string;
  etat: string;
  /** Intégré, rendu au lead, en échec, ou fini sans intégration (L1123 : sa branche attend la revue et l'intégration). */
  fini: boolean;
  /** Clos par `cadence run --clore` (le lead l'a traité : intégré à la main ou travail archivé). */
  clos: boolean;
  /** Refusé au lancement (environnement périmé, npm ci interrompu, connexion perdue, plafond de coût) : aucune session jouée, ni worktree ni branche gardés, rien à relire. */
  sansSession: boolean;
  branche?: string;
  /** L'heure ISO du début du run (le dernier run d'un lot est celui qui a commencé le plus tard). */
  debut?: string;
  /** L1231 : l'heure ISO où le run a fini (sa dernière étape « fin ») ; absente d'un état plus ancien que les étapes ou d'un run qui n'a pas fini. */
  fin?: string;
  /** L1231 : le sha de la cible après l'intégration (run intégré) ; absent sinon. */
  integre?: string;
}

/** L1231 : l'heure de fin qu'un état de run écrit lui-même (sa dernière étape « fin »), ou undefined. */
export function finEcrite(s: Pick<RunState, 'etapes'>): string | undefined {
  const e = Array.isArray(s.etapes) ? s.etapes.filter((x) => x?.nom === 'fin').at(-1) : undefined;
  return typeof e?.depuis === 'string' && !Number.isNaN(Date.parse(e.depuis)) ? e.depuis : undefined;
}

/**
 * Le dernier état de run de chaque lot du dépôt `repo` : `<dossier du dépôt>/.cadence-run` (comme run.ts), et (revue L1094) les runs lancés depuis
 * un worktree du dépôt (`runsDuDepot` de L1140 : leur `repo` est le worktree, leur `depot` le dépôt principal, leur état parfois voisin du worktree).
 */
export function lastRunByLot(repo: string): Map<string, LastRun> {
  const out = new Map<string, LastRun & { debut: string }>();
  for (const raw of runsDuDepot(join(dirname(repo), '.cadence-run'), repo)) {
    const s = validState(raw);
    for (const lot of s ? lotsJoues(s) : []) {
      const prev = out.get(lot);
      if (!prev || s!.debut >= prev.debut) out.set(lot, dernierRun(s!));
    }
  }
  return out;
}

/** Un run refusé au lancement, lu dans les champs de son état : aucune session jouée, rien à relire ni à mesurer. */
export const sansSessionJouee = (s: Partial<RunState>): boolean =>
  !!s.perime_au_lancement || !!s.interrompu_au_lancement || !!s.connexion_au_lancement || !!s.plafond?.au_lancement;

/**
 * La fin d'un run, la même pour `inspect`, `perf` et `corrections --until` : `fin`, sinon sa clôture. Un run fini sans intégration est clos après
 * sa revue, parfois un autre jour : sa fin est celle qu'il a écrite, pas sa clôture.
 */
export const finDuRun = (s: Partial<Pick<RunState, 'etat' | 'fin' | 'etapes' | 'clos'>>): string | undefined =>
  s.fin ?? (s.etat === 'fini-sans-integration' ? finEcrite(s) : undefined) ?? s.clos?.date;

/** Ce que `lastRunByLot` garde d'un état de run. */
function dernierRun(s: RunState): LastRun & { debut: string } {
  const fini = statusOf(s) !== null || s.etat === 'fini-sans-integration';
  const fin = fini ? finEcrite(s) : undefined;
  const integre = s.etat === 'integre' && typeof s.integre === 'string' && s.integre ? s.integre : undefined;
  return {
    id: s.id, etat: s.etat, fini, clos: !!s.clos, sansSession: sansSessionJouee(s), debut: s.debut,
    ...(s.branche ? { branche: s.branche } : {}), ...(fin ? { fin } : {}), ...(integre ? { integre } : {}),
  };
}

/** Le lot du plan qu'un run cite, pour sa visibilité et sa revue d'ergonomie. */
type PlanLot = Pick<Lot, 'id'> & Partial<Pick<Lot, 'visible' | 'ux'>>;

/** Une étape `run` : début, fin, coût rapporté par Claude Code, modèle de la dernière session, jetons de ses sessions. */
const runStep = (s: RunState, n: number): CostedStep => ({
  n,
  kind: 'run',
  status: 'ok',
  model: s.passes?.at(-1)?.modele ?? s.modele ?? 'opus',
  started: s.debut,
  ...(s.fin ? { ended: s.fin } : {}),
  ...(typeof s.cout_usd === 'number' && Number.isFinite(s.cout_usd) ? { amount: s.cout_usd } : {}),
  ...runTokens(s.passes),
});

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/**
 * L820 : les jetons d'un run, sommés sur ses sessions — `counted` (entrée + écriture du cache + sortie, le compte des journaux de vague), `usage`
 * (les quatre compteurs) et `reviewCounted` (ses agents de revue). Rien quand une session n'en a pas de lisibles (arrêtée avant son result, état
 * plus ancien que L820) : un compte partiel passerait pour un lot plus léger.
 */
function runTokens(passes: RunState['passes']): Pick<JournalStep, 'counted' | 'usage' | 'reviewCounted'> {
  const read = (passes ?? []).map((p) => {
    const t = p?.jetons;
    const v = t && typeof t === 'object'
      ? [t.entree, t.ecriture_cache, t.lecture_cache, t.sortie, t.revue ?? 0].map(count)
      : [];
    return v.length && v.every((x) => x !== null) ? (v as number[]) : null;
  });
  if (read.length === 0 || read.some((x) => x === null)) return {};
  const [input, cacheWrite, cacheRead, output, review] = [0, 1, 2, 3, 4].map((i) => read.reduce((sum, x) => sum + x![i], 0));
  const counted = input + cacheWrite + output;
  return { counted, usage: { input, cacheWrite, cacheRead, output }, reviewCounted: Math.min(review, counted) };
}

/**
 * Les passes de correction d'un run : une par run de correction après revue (`correction_revue`), dont le constat est le verdict de la revue non conforme
 * (il se classe par cause comme un constat de revue, et nourrit le goulot), et une par porte rouge rendue à la session (`corrections`), sans constat
 * (des tests rouges).
 */
function runPasses(s: RunState, project: string, lot: string, visible: boolean): JournalPass[] {
  const pass = (k: string, findings: string[] = [], commits: string[] = []): JournalPass => ({
    key: `${RUN_PASS}${s.id}/${k}`, project, lot, visible, findings, commits, ...(s.fin ? { fixEnded: s.fin } : {}),
    ...(findings.length ? { reviewKind: 'review' } : {}),
  });
  // Les commits d'une correction de porte sont ceux que l'état compte ; sans compte (correction ancienne), la passe est non mesurée, jamais « sans commit »
  const gate = (c: { commits?: unknown }, i: number): JournalPass => (typeof c?.commits === 'number'
    ? pass(`porte-${i + 1}`, [], c.commits > 0 ? [`${c.commits} commit(s) de la correction (L842)`] : [])
    : { ...pass(`porte-${i + 1}`), nonMesure: true });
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
    wave: RUN_JOURNAL, journalCreated: runs[0].debut, journalReadable: true, decisions: [], project, lot, visible, small: false,
    status: statusOf(runs.at(-1)!)!, steps,
    implemented: runs.some((s) => (IMPLEMENTED.has(s.etat) && !s.perime_au_lancement) || (s.etat === 'plafond-cout' && !s.plafond?.au_lancement)),
    passes: runs.flatMap((s) => runPasses(s, project, lot, visible)),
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

/**
 * Ajoute les jetons d'une étape à ceux de sa sorte, pour l'étape qui porte la hausse : la revue faite dans une session de run (`reviewCounted`, L820)
 * va sous `review`, le reste sous `kind`.
 */
export function addTokensByKind(kinds: Map<string, number>, x: Pick<JournalStep, 'counted' | 'reviewCounted'>, kind: string): void {
  const add = (k: string, v: number) => kinds.set(k, (kinds.get(k) ?? 0) + v);
  add(kind, (x.counted ?? 0) - (x.reviewCounted ?? 0));
  if (x.reviewCounted) add('review', x.reviewCounted);
}

/** Les jetons de revue d'une étape : tous ceux d'une étape de revue, la part de ses agents de revue pour une étape de run (L820). */
export const reviewTokens = (x: Pick<JournalStep, 'counted' | 'reviewCounted'>, isReview: boolean): number => (isReview ? x.counted ?? 0 : x.reviewCounted ?? 0);

/**
 * Sans grille de prix, un lot ne se chiffre que si au moins une étape porte son montant (les runs) et que les autres ne comptent rien : un lot
 * sans aucun montant est n/d, jamais 0 (L820) ; avec une grille, toujours.
 */
export const costedWithoutGrid = (prices: PriceGrid | null, steps: CostedStep[]): boolean =>
  prices !== null
  || (steps.some((x) => x.amount !== undefined) && steps.every((x) => x.amount !== undefined || (x.usage === undefined && x.counted === undefined)));

/**
 * Les avertissements du coût : sans grille, coût n/d (sauf les lots faits par run seulement, qui ont leur `cout_usd`) ;
 * coût en dollars sous une grille d'une autre monnaie.
 */
export function costWarnings(states: RunState[], prices: PriceGrid | null, currency?: string): string[] {
  if (!prices) return [states.length === 0 ? 'perf : aucune grille de prix (cadence.yaml perf.prices), coût n/d' : 'perf : aucune grille de prix (cadence.yaml perf.prices), coût n/d sauf pour les lots faits par cadence run seulement (cout_usd)'];
  const dollars = states.some((s) => typeof s.cout_usd === 'number' && s.cout_usd > 0);
  return currency && dollars && !/^(\$|US\$|USD)$/i.test(currency) ? [`perf : le coût d'un run est en dollars (cout_usd de Claude Code), la grille en ${currency} : coût par lot livré mêlé`] : [];
}
