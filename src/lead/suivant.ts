// `cadence suivant`. Sans modèle et sans rien lancer, il dit depuis un dossier parent le prochain `projet:lot` à
// lancer, ou « rien » avec la raison. Il ne recalcule ni l'ordre ni les lots tirables : il lit le tour
// (`leadTourEntries`, la ligne « tirables, ressources libres ») et y ajoute ce que le tour ne tranche pas — créneaux,
// dépôts tenus (run, tâche locale, livraison, porte, banc ; un run aux fichiers disjoints du lot ne tient pas le dépôt, L892), lots en cours sans run ni commit,
// runs des autres machines déclarées (clé `moteur:`, L1020 : un lot qui tourne ailleurs n'est jamais « à reprendre »).
import { resolve } from 'node:path';
import { planLoader } from '../plan/plan-config.js';
import { PorteRefusee, porteRefuseeTexte } from '../porte/porte-config.js';
import { porteDuTirage } from '../porte/porte-du-lead.js';
import { gitRoot } from '../git.js';
import type { Day } from '../dates.js';
import { leadTourEntries, TITLE_MAX, truncate, type TourEntry } from './lead.js';
import type { FreeLot } from '../plan/ready-free.js';
import type { Lot, Plan } from '../plan/plan.js';
import { isRecurring } from '../plan/recurring.js';
import { currentState } from '../plan/plan-states.js';
import { decisionPending, drawFilter } from './tirage.js';
import { filesOverlap, lotFiles } from '../plan/lot-files.js';
import { cadenceHome, freeSlots, liveRuns, outsideSessions } from '../registre/registry.js';
import { repoHolders } from '../repo/repo-held.js';
import { localHolding } from '../repo/repo-busy.js';
import { localLotOf } from '../repo/local-task.js';
import { startedElsewhere } from '../plan/started-elsewhere.js';
import { lockStatus } from '../session/session.js';
import { sharedStateDir } from '../session/state.js';
import { lastRunByLot } from '../perf/perf-runs.js';
import { linkCommits } from '../plan/link.js';
import { planCommits, unreviewedByLot, workCommits } from '../plan/audit.js';
import { tenueDuDepot, tenueTexte } from '../repo/tenue.js';
import { disponibilite, machineLines, raisonAttente, type Disponibilite } from './lancement.js';
import { filtreDistant, runsDistants } from './runs-distants.js';

/** Le lot rendu : `en cours` (doing au plan, sans run ni commit : à reprendre) passe avant `neuf` (tirable, ressources libres). */
interface NextLot {
  project: string;
  lot: string;
  title: string;
  kind: 'en cours' | 'neuf';
  dir: string;
  /** Lot neuf en tête des tirables (validé par l'humain, ou son événement `apres:` passé), et pourquoi ; absent sinon. */
  head?: string;
  /** La machine où le lancer, retenue par les sondes de la clé `lancement:` ; absente sans la clé. */
  machine?: string;
  /** L892 : les lots des runs vivants du même dépôt à côté desquels il part, fichiers disjoints ; absent dans un dépôt libre. */
  beside?: string[];
}

export interface Suivant {
  next: NextLot | null;
  /** Pourquoi rien, quand `next` est null. */
  reason?: string;
  slots: { free: number; cap: number };
  /** Projets sautés, dans l'ordre du tour, avec leur raison (dépôt tenu, plan illisible). */
  skipped: { project: string; reason: string }[];
  /** Lots en cours qui ne sont pas à relancer (run fini, commits : en revue ou en livraison), avec leur raison (« attend la revue… »). */
  waiting: { project: string; lot: string; reason: string }[];
  /** La disponibilité des machines lue pour le lot rendu (clé `lancement:`) ; absente sans la clé ou sans lot à lancer. */
  machine?: Disponibilite;
  /** L930 : les projets du tour dans l'ordre priority:, avec leur dossier ; la garde de cadence run y situe son dépôt par rapport au lot rendu. */
  order: { project: string; dir: string }[];
  /** L1020 : les machines de la clé `moteur:` dont l'état n'a pu être lu, avec la cause ; absent quand toutes l'ont été (ou sans la clé). */
  illisibles?: string[];
}

type LiveRun = ReturnType<typeof liveRuns>[number];

/** Au plus deux cadence run vivants dans un même dépôt (L892) : un troisième lot du dépôt attend. */
const RUNS_PER_REPO = 2;

/** « cadence run r1 (L1) vivant » : un run vivant nommé dans la raison d'un dépôt tenu. */
const runText = (run: LiveRun): string => `cadence run ${run.id}${run.lot ? ` (${run.lot})` : ''} vivant`;

/**
 * Ce qui tient le dépôt de `dir` : une raison quand une tâche locale du lead, une livraison (verrou de cadence deliver, comme la colonne du tour),
 * une publication ouverte ou un banc (L956, `tenueDuDepot` : « tenu par la publication 2.0.21 (depuis 15:19, porte a1b2c3d) »), une porte (verify --gate) le tient ; ses cadence run vivants quand eux seuls le tiennent (L892 : un autre lot du dépôt
 * peut partir à côté si leurs fichiers ne se recoupent pas, voir `parallelOf`) ; null quand rien ne le tient.
 */
function repoHold(dir: string, env: NodeJS.ProcessEnv, now: Date, home = cadenceHome()): { reason: string } | { runs: LiveRun[] } | null {
  const root = gitRoot(dir) ?? resolve(dir);
  const local = localHolding(root);
  if (local) return { reason: `tâche locale ${localLotOf(local.wave)} en cours (pid ${local.pid})` };
  if (lockStatus(sharedStateDir(root))?.live) return { reason: 'livraison en cours (cadence deliver)' };
  // la publication avant sa porte : « tenu par la publication 2.0.21 (…, porte a1b2c3d) » dit pourquoi la porte tourne
  const tenue = tenueDuDepot(root, home, env, now);
  if (tenue) return { reason: tenueTexte(tenue) };
  const holder = repoHolders(root, false).find((h) => h.kind !== 'run');
  if (holder) return { reason: `tenu par ${holder.label} depuis ${holder.since.slice(11, 16)}` };
  const runs = liveRuns(home).filter((r) => resolve(r.repo) === resolve(root));
  return runs.length ? { runs } : null;
}

/** Les lots des runs vivants d'un dépôt et leurs fichiers déclarés, quand un lot de plus peut partir à côté. */
interface Parallel {
  running: { id: string; files: string[] }[];
}

/**
 * L892 : un dépôt que seuls des cadence run tiennent reste ouvert à un lot de plus quand chaque run sert un lot du plan dont la note
 * « fichiers : … » déclare les fichiers (`lotFiles`), et qu'il y a moins de RUNS_PER_REPO runs ; sinon la raison pour laquelle il est tenu.
 */
function parallelOf(runs: LiveRun[], plan: Plan): Parallel | string {
  if (runs.length >= RUNS_PER_REPO) return `${runs.map(runText).join(', ')} (${RUNS_PER_REPO} runs au plus par dépôt)`;
  const running: Parallel['running'] = [];
  for (const run of runs) {
    const lot = run.lot ? plan.lots().find((l) => l.id === run.lot) : undefined;
    const files = lot ? lotFiles(lot) : null;
    if (!files) return runText(run);
    running.push({ id: lot!.id, files });
  }
  return { running };
}

/** Le lot peut-il partir à côté des runs du dépôt : ses fichiers déclarés ne recoupent ceux d'aucun run. Sans fichiers déclarés, non. */
function fitsBeside(lot: Lot, p: Parallel): boolean {
  const files = lotFiles(lot);
  return files !== null && p.running.every((r) => filesOverlap(files, r.files) === null);
}

/**
 * Le réglage de tirage du projet (`porte.continue`) ; cadence.yaml absent : aucun. Un cadence.yaml que la porte de livraison de cette cadence
 * refuserait (ancien nom `orchestrate:`, porte.testReplay sur une porte composée, YAML illisible…) lève `PorteRefusee` : le projet est sauté avec
 * la raison. L1073 : avant, seul l'ancien nom sautait le projet ; le reste était tu, le lot partait sur une machine dont la cadence l'acceptait
 * et la porte du lead le refusait à la livraison, après un run vert.
 */
const drawSetting = (dir: string) => porteDuTirage(gitRoot(dir) ?? dir);

/** Le lot est-il écarté du tirage (« à décider », continue.exclude, « non tirable », maxEstimate) ? */
const excluded = (lot: Lot, x: Pick<OpenRepo, 'setting' | 'ecarte' | 'parallel'>): boolean =>
  decisionPending(lot) || drawFilter(lot, x.setting) !== null || x.ecarte(lot) || (x.parallel !== undefined && !fitsBeside(lot, x.parallel));

/**
 * Les lots `doing` du plan qu'aucun run vivant ni `raf start` en attente ne sert, partagés en deux. `waiting` : le lot a un run du registre (intégré, rendu,
 * ou en attente d'une réponse) ou des commits de travail — il est en revue ou en livraison, jamais à relancer
 * (un lot au run intégré n'est pas « à reprendre »). `resume` : commencé sans run ni commit, à reprendre avant un neuf.
 */
function doingLots(x: OpenRepo, home: string): { resume: Lot[]; waiting: { lot: string; reason: string }[] } {
  const root = gitRoot(x.dir) ?? resolve(x.dir);
  const started = startedElsewhere(root, home);
  const doing = x.plan.lots().filter((l) => l.status === 'doing' && !isRecurring(l) && !started.has(l.id) && !excluded(l, x));
  // L933 : un lot d'un plan à états projetés dont l'état n'est pas « en cours » (teste, bloque) n'est pas à reprendre, run ou pas
  const elsewhere = doing.flatMap((l) => {
    const state = otherState(x.plan, l);
    return state === null ? [] : [{ lot: l.id, reason: `${l.id} à l'état « ${state} », pas en cours : ni à reprendre ni à relancer` }];
  });
  const candidates = doing.filter((l) => otherState(x.plan, l) === null);
  if (!candidates.length) return { resume: [], waiting: elsewhere };
  const runs = lastRunByLot(root);
  const commits = candidates.some((l) => !runs.has(l.id)) ? workByLotId(x.plan, root) : new Map<string, unknown[]>();
  const why = candidates.map((l) => ({ lot: l, reason: waitingReason(l.id, runs.get(l.id), commits.get(l.id)?.length ?? 0) }));
  return {
    resume: why.filter((w) => w.reason === null).map((w) => w.lot),
    waiting: [...elsewhere, ...why.flatMap((w) => (w.reason === null ? [] : [{ lot: w.lot.id, reason: w.reason }]))],
  };
}

/**
 * L933 : l'état d'un lot doing d'un plan à états projetés quand ce n'est pas l'état « en cours » (null sinon). L'état « en cours » est le premier
 * état doing déclaré : dans `plan.states` (l'état bloqué mis à part ; un lot sans `state:` y est à l'état par défaut de son statut), ou parmi les
 * états d'origine que `plan.statuses` traduit en doing (plan tenu par un autre outil). Un plan sans états projetés : tout lot doing est en cours.
 */
function otherState(plan: Plan, lot: Lot): string | null {
  const model = plan.stateModel;
  if (model) {
    const state = currentState(model, lot);
    return state === Object.keys(model.states).find((s) => model.states[s] === 'doing' && s !== model.blocked) ? null : state;
  }
  const statuses = plan.settings.format?.statuses ?? {};
  const inProgress = Object.keys(statuses).find((s) => statuses[s] === 'doing');
  return lot.foreignState === undefined || lot.foreignState === inProgress ? null : lot.foreignState;
}

/** Pourquoi un lot en cours n'est pas à relancer (son dernier run, sinon ses commits de travail), ou null : ni run ni commit, à reprendre. */
function waitingReason(id: string, run: { id: string; etat: string; fini: boolean } | undefined, commits: number): string | null {
  if (run) {
    const state = run.etat === 'integre' ? 'intégré' : run.fini ? `rendu au lead (${run.etat})` : `en ${run.etat}, se reprend par ce run`;
    return `${id} attend la revue (run ${run.id} ${state})`;
  }
  return commits ? `${id} attend la revue (${commits} commit${commits > 1 ? 's' : ''}, sans run)` : null;
}

/**
 * L1094 : les lots neufs de `ids` (tirables au tour, pas `doing` au plan) qu'un run ou des commits ont déjà faits et qui attendent le lead, id → raison :
 * un dernier run non clos qui n'est pas intégré (rendu au lead, ou en cours, en attente d'une réponse ou du quota : il se reprend), ou des commits du
 * lot que sa revue ne couvre pas (`unreviewedByLot`, ceux que compte la porte de `raf done` et la ligne « revue en attente » du tour). Vécu 07-12 : un
 * lot fini et en revue, resté `todo` au plan, relancé deux fois. Un run clos (`cadence run --clore`) ou intégré ne retient pas le lot : ses commits
 * décident, et un lot dont la revue couvre tout (verdict à reprendre, par exemple) se relance. git illisible : aucun commit compté.
 */
function inReview(x: OpenRepo, ids: string[]): Map<string, string> {
  if (!ids.length) return new Map();
  const root = gitRoot(x.dir) ?? resolve(x.dir);
  const runs = lastRunByLot(root);
  const commits = unreviewedOf(x.plan, root, ids);
  return new Map(ids.flatMap((id) => {
    const reason = reviewReason(id, runs.get(id), commits.get(id)?.length ?? 0);
    return reason === null ? [] : [[id, reason] as const];
  }));
}

/** Les commits non revus des lots `ids` (`unreviewedByLot`) ; git illisible : aucun, les runs seuls décident. */
function unreviewedOf(plan: Plan, root: string, ids: string[]): Map<string, unknown[]> {
  try {
    return unreviewedByLot(plan, root, ids);
  } catch {
    return new Map();
  }
}

/** Pourquoi un lot neuf attend le lead (son dernier run non clos ni intégré, ses commits non revus), ou null : il se tire. */
function reviewReason(id: string, run: { id: string; etat: string; fini: boolean; clos: boolean } | undefined, n: number): string | null {
  const unreviewed = n ? `${n} commit${n > 1 ? 's' : ''} non revu${n > 1 ? 's' : ''}` : '';
  const open = run && !run.clos ? run : undefined;
  if (open && open.etat !== 'integre') {
    const state = open.fini ? `rendu au lead (${open.etat}) : l'intégrer, ou cadence run --clore ${open.id}` : `en ${open.etat}, se reprend par ce run`;
    return `${id} attend la revue (run ${open.id} ${state}${unreviewed ? ` ; ${unreviewed}` : ''})`;
  }
  if (!unreviewed) return null;
  return `${id} attend la revue (${unreviewed}${open ? `, run ${open.id} intégré` : ''})`;
}

/** Les commits de travail de chaque lot (ni plan seul, ni version, ni acquittés), d'un seul `git log` ; git illisible : aucun. */
function workByLotId(plan: Plan, root: string): Map<string, unknown[]> {
  try {
    const linked = linkCommits(plan.lots(), planCommits(plan, root), plan.refs);
    return new Map([...linked.byLot].map(([id, cs]) => [id, workCommits(plan, root, cs)]));
  } catch {
    return new Map();
  }
}

/**
 * Le prochain `projet:lot` à lancer depuis `parent`, sans rien lancer ni écrire au plan. Ordre : celui du tour
 * (`priority:` du cadence.yaml du dossier, puis alphabétique). Créneaux libres du registre à 0 : rien. Un dépôt tenu
 * est sauté ; un dépôt que seuls des cadence run tiennent, aux fichiers déclarés, n'offre que les lots aux fichiers disjoints des leurs (L892). Un lot en cours sans run (vivant ou fini) ni commit, dans l'ordre des projets, passe avant tout lot neuf ;
 * puis un lot en tête des tirables (validé par l'humain, ou son événement `apres:` passé), dans l'ordre des projets ;
 * sinon le premier lot de la ligne « tirables, ressources libres » que le réglage de tirage du projet n'écarte pas.
 * `entries` : le tour déjà calculé (lead tour l'a), sinon il est lu ici. Avec la clé `lancement:`, le lot trouvé porte
 * la machine retenue par les sondes ; aucune machine sous ses seuils, ou sondes illisibles : rien, « attendre ».
 */
export function suivant(parent: string, today: Day, o: { cap: number; env: NodeJS.ProcessEnv; now: Date; depth?: number; entries?: TourEntry[] }): Suivant {
  const s = avecDistants(parent, today, o);
  // La disponibilité des machines décide le lancement, après le plafond (garde-fou) ; les sondes ne sont lues que s'il y a un lot à lancer
  if (!s.next) return s;
  const d = disponibilite(parent, o.env, { home: cadenceHome(), now: o.now });
  if (!d) return s;
  if (d.choix) return { ...s, next: { ...s.next, machine: d.choix }, machine: d };
  return { ...s, next: null, reason: `attendre, ${raisonAttente(d)} (${s.next.project}:${s.next.lot} attend)`, machine: d };
}

/**
 * L1020 : le tirage de `cadence suivant` avec les runs des autres machines (clé `moteur:`, `runsDistants`) : un run distant tient son dépôt
 * comme un run du registre, un lot vu fini ailleurs attend d'être récupéré, et une machine illisible empêche de proposer un lot à reprendre.
 * Sans la clé : le tirage seul.
 */
function avecDistants(parent: string, today: Day, o: Omit<Tirage, 'tenus' | 'ecarte'>): Suivant {
  const entries = o.entries ?? leadTourEntries(parent, today, undefined, o.depth);
  const d = runsDistants(parent, entries, { env: o.env, now: o.now, home: cadenceHome() });
  if (!d) return prochainLot(parent, today, { ...o, entries });
  const f = filtreDistant(d);
  const s = prochainLot(parent, today, { ...o, entries, tenus: d.tenus, ecarte: f.ecarte });
  return { ...s, waiting: [...s.waiting, ...f.ecartes.values()], ...(d.illisibles.length ? { illisibles: d.illisibles } : {}) };
}

/**
 * Ce que le moteur de lots (L1081) ajoute au calcul : `tenus`, les projets tenus ailleurs (run délégué sur une autre machine, lot lancé à l'instant),
 * projet du tour → raison ; `ecarte`, un lot que le moteur ne tire pas (déjà lancé, refusé deux fois, lot de banc, travail dans un autre dépôt) ;
 * `cap` à l'infini : les places des machines déclarées remplacent le plafond de sessions.
 */
interface Tirage {
  cap: number;
  env: NodeJS.ProcessEnv;
  now: Date;
  depth?: number;
  entries?: TourEntry[];
  tenus?: Map<string, string>;
  ecarte?: (project: string, lot: Lot) => boolean;
}

/** Le prochain lot dans l'ordre, sans regarder les machines (le calcul de `cadence suivant` sans `lancement:`, et celui du moteur de lots). */
export function prochainLot(parent: string, today: Day, o: Tirage): Suivant {
  const home = cadenceHome();
  const free = freeSlots(o.cap, outsideSessions(home, o.now));
  const slots = { free, cap: o.cap };
  const entries = o.entries ?? leadTourEntries(parent, today, undefined, o.depth);
  const order = entries.flatMap((e) => (e.dir ? [{ project: e.row.project, dir: e.dir }] : []));
  if (!order.length) return { next: null, reason: `aucun projet sous ${parent}`, slots, skipped: [], waiting: [], order };
  if (free <= 0) return { next: null, reason: `créneaux pleins, ${free} libre sur ${o.cap}`, slots, skipped: [], waiting: [], order };
  const { open, skipped } = openRepos(entries, o, home);
  const waiting: Suivant['waiting'] = [];
  const pick = (x: OpenRepo, l: Pick<Lot, 'id' | 'title'>, kind: NextLot['kind'], head?: string): Suivant => ({
    next: {
      project: x.project, lot: l.id, title: l.title, kind, dir: x.dir, ...(head ? { head } : {}),
      ...(x.parallel ? { beside: x.parallel.running.map((r) => r.id) } : {}),
    }, slots, skipped, waiting, order,
  });
  for (const x of open) {
    const d = doingLots(x, home);
    waiting.push(...d.waiting.map((w) => ({ project: x.project, ...w })));
    if (d.resume[0]) return pick(x, d.resume[0], 'en cours');
  }
  // Les lots tirables d'un dépôt, lus une fois au premier besoin : sans ceux que le tirage écarte, ni (L1094) ceux rendus en attente de revue, dits dans `waiting`
  const candidates = new Map<OpenRepo, FreeLot[]>();
  const drawable = (x: OpenRepo): FreeLot[] => {
    const known = candidates.get(x);
    if (known) return known;
    const byId = new Map(x.plan.lots().map((l) => [l.id, l]));
    const free = x.free.filter((f) => {
      const lot = byId.get(f.id);
      return lot && !excluded(lot, x);
    });
    const review = inReview(x, free.map((f) => f.id));
    waiting.push(...[...review].map(([lot, reason]) => ({ project: x.project, lot, reason })));
    const out = free.filter((f) => !review.has(f.id));
    candidates.set(x, out);
    return out;
  };
  // Un lot en tête des tirables (validé par l'humain, ou son apres: passé) passe avant les lots neufs de tous les projets, dans l'ordre du tour
  for (const x of open) {
    const ready = drawable(x).find((f) => x.head.has(f.id));
    if (ready) return pick(x, ready, 'neuf', x.head.get(ready.id));
  }
  for (const x of open) {
    const ready = drawable(x)[0];
    if (ready) return pick(x, ready, 'neuf');
  }
  const reason = skipped.length ? 'aucun lot tirable aux ressources libres dans un dépôt libre' : 'aucun lot tirable aux ressources libres';
  return { next: null, reason, slots, skipped, waiting, order };
}

/** Un projet du tour dont le dépôt est libre, avec son plan lu et son réglage de tirage. */
interface OpenRepo {
  project: string;
  dir: string;
  plan: Plan;
  free: FreeLot[];
  /** Les lots en tête des tirables du projet (`TourRow.head`), id → pourquoi. */
  head: Map<string, string>;
  setting: ReturnType<typeof drawSetting>;
  /** Le filtre du moteur de lots sur ce projet (`Tirage.ecarte`) ; toujours faux pour `cadence suivant`. */
  ecarte: (lot: Lot) => boolean;
  /** L892 : le dépôt n'est tenu que par des cadence run aux fichiers déclarés ; seul un lot aux fichiers disjoints des leurs est tiré. */
  parallel?: Parallel;
}

/** Les projets du tour, dans son ordre, partagés entre dépôts libres et projets sautés (dépôt tenu, plan illisible) avec leur raison. */
function openRepos(entries: TourEntry[], o: Pick<Tirage, 'env' | 'now' | 'tenus' | 'ecarte'>, home: string): { open: OpenRepo[]; skipped: Suivant['skipped'] } {
  const open: OpenRepo[] = [];
  const skipped: Suivant['skipped'] = [];
  for (const { dir, row } of entries) {
    if (!dir) continue; // ligne d'erreur du cadence.yaml du dossier : l'ordre retombe sur l'alphabétique, le tour la dit
    const elsewhere = o.tenus?.get(row.project);
    const held = row.error ? null : elsewhere ? { reason: elsewhere } : repoHold(dir, o.env, o.now, home);
    const x = held && 'reason' in held ? `dépôt tenu : ${held.reason}` : openRepo(dir, row, held, o);
    if (typeof x === 'string') skipped.push({ project: row.project, reason: x });
    else open.push(x);
  }
  return { open, skipped };
}

/** Le projet ouvert au tirage, à côté de ses runs vivants (`runs`, L892) s'il en a, ou la raison pour laquelle il est sauté. */
function openRepo(dir: string, row: TourEntry['row'], runs: { runs: LiveRun[] } | null, o: Pick<Tirage, 'ecarte'>): OpenRepo | string {
  try {
    if (row.error) throw new Error(row.error);
    const plan = planLoader(gitRoot(dir) ?? dir)();
    const parallel = runs ? parallelOf(runs.runs, plan) : undefined;
    if (typeof parallel === 'string') return `dépôt tenu : ${parallel}`;
    return {
      project: row.project, dir, plan, free: row.free ?? [],
      head: new Map((row.head ?? []).map((h) => [h.id, h.why])), setting: drawSetting(dir),
      ecarte: (lot) => o.ecarte?.(row.project, lot) ?? false, ...(parallel ? { parallel } : {}),
    };
  } catch (err) {
    if (err instanceof PorteRefusee) return porteRefuseeTexte(err.refus);
    return `plan illisible : ${(err as Error).message.split('\n')[0]}`;
  }
}

/** La ligne du tour : « prochain dans l'ordre : projet:lot titre (en cours sans run ni commit : à reprendre) », ou « rien (raison) ». */
export function suivantLine(s: Suivant): string {
  if (!s.next) return `prochain dans l'ordre : rien (${s.reason})`;
  return `prochain dans l'ordre : ${s.next.project}:${s.next.lot} ${truncate(s.next.title, TITLE_MAX)}${nextNote(s.next)}${s.next.machine ? ` · sur ${s.next.machine}` : ''}`;
}

/** La parenthèse de la ligne du tour : lot en cours à reprendre, ou lot en tête et pourquoi. */
const nextNote = (n: NextLot): string =>
  (n.kind === 'en cours' ? ' (en cours sans run ni commit : à reprendre)' : n.head ? ` (en tête : ${n.head})` : '') + (n.beside ? ` (${besideText(n.beside)})` : '');

/** « à côté du run de L1, fichiers disjoints » : le lot part dans un dépôt où tournent déjà ces lots (L892). */
const besideText = (lots: string[]): string => `à côté du run de ${lots.join(', ')}, fichiers disjoints`;

/** La sortie texte de `cadence suivant` : le lot ou « rien », puis une ligne par projet sauté et par lot en cours qui attend sa revue. */
export function suivantLines(s: Suivant): string[] {
  const kind = (n: NextLot): string => (n.kind === 'en cours' ? 'en cours sans run ni commit : à reprendre' : n.head ? `neuf, en tête : ${n.head}` : 'neuf');
  const head = s.next
    ? `${s.next.project}:${s.next.lot} · ${truncate(s.next.title, TITLE_MAX)} · ${kind(s.next)}${s.next.beside ? ` · ${besideText(s.next.beside)}` : ''}`
      + ` · créneaux libres ${s.slots.free} sur ${s.slots.cap}`
    : `rien : ${s.reason} · créneaux libres ${s.slots.free} sur ${s.slots.cap}`;
  return [
    s.next?.machine ? `${head} · sur ${s.next.machine}` : head, ...(s.machine ? machineLines(s.machine) : []),
    ...s.skipped.map((k) => `  sauté ${k.project} : ${k.reason}`), ...s.waiting.map((w) => `  pas à relancer ${w.project}:${w.reason}`),
    ...(s.illisibles ?? []).map((m) => `  machine ${m} : aucun lot en cours proposé à reprendre`),
  ];
}
