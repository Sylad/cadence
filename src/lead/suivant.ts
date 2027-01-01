// `cadence suivant`. Sans modèle et sans rien lancer, il dit depuis un dossier parent le prochain `projet:lot` à
// lancer, ou « rien » avec la raison. Il ne recalcule ni l'ordre ni les lots tirables : il lit le tour
// (`leadTourEntries`, la ligne « tirables, ressources libres ») et y ajoute ce que le tour ne tranche pas — créneaux,
// dépôts tenus (tâche locale, livraison, porte, banc), dépôts pleins (L1096 : `moteur.parDepot` runs au plus, runs délégués compris ; un run
// seul ne tient plus son dépôt, un lot part à côté sauf fichiers déclarés qui recoupent, L892), lots en cours sans run ni commit, runs des autres
// machines déclarées (clé `moteur:`, L1020 : un lot qui tourne ailleurs n'est jamais « à reprendre »).
import { resolve } from 'node:path';
import { planLoader } from '../plan/plan-config.js';
import { PorteRefusee, porteRefuseeTexte } from '../porte/porte-config.js';
import { porteDuTirage } from '../porte/porte-du-lead.js';
import { gitRoot } from '../git.js';
import type { Day } from '../dates.js';
import { headOf } from '../plan/apres.js';
import { leadTourEntries, projetsVoisins, TITLE_MAX, truncate, type TourEntry } from './lead.js';
import { taken, takenLot, type FreeLot, type Taken } from '../plan/ready-free.js';
import type { Lot, Plan } from '../plan/plan.js';
import { isDormant, runsOfThisPass } from '../plan/recurring.js';
import { currentState } from '../plan/plan-states.js';
import { decisionPending, drawFilter } from './tirage.js';
import { lotPrealable, type PlanDuTirage } from './prealable.js';
import { cadenceHome, freeSlots, outsideSessions } from '../registre/registry.js';
import { startedElsewhere } from '../plan/started-elsewhere.js';
import { lastRunByLot, type LastRun } from '../perf/perf-runs.js';
import { linkCommits } from '../plan/link.js';
import { planCommits, workByLot } from '../plan/audit.js';
import { enRevueIntegre, inReview, nonRevus } from './en-revue.js';
import { disponibilite, machineLines, raisonAttente, type Disponibilite } from './lancement.js';
import { filtreDistant, runsDistants, type RunsDistants } from './runs-distants.js';
import { lignesHorsMoteur, lotsHorsMoteur, type LotHorsMoteur } from './hors-moteur.js';
import { affiniteDepuis, parDepotDepuis, reserveDepuis } from './moteur-config.js';
import { enCoursParDepot, fitsBeside, parallelOf, pleinTexte, repoHold, sansLot, tourne, unir, type Ailleurs, type Parallel } from './suivant-runs.js';
import { lotsDits } from '../../scripts/fournee-run.mjs';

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
  /** L1121 : les seules machines où `moteur.affinite` laisse lancer ce projet, quand la machine courante n'en est pas ; absent : lançable ici. */
  reserve?: string[];
  /** L892, L1096 : les runs du même dépôt (leur lot, sinon ce qu'ils sont) à côté desquels il part ; absent dans un dépôt sans run. */
  beside?: string[];
  /** L1107 : les ressources que le lot prend (`uses:`, banc…), libres au moment du tirage ; absent sans ressource. */
  uses?: string[];
}

export interface Suivant {
  next: NextLot | null;
  /** Pourquoi rien, quand `next` est null. */
  reason?: string;
  slots: { free: number; cap: number };
  /** Projets sautés, dans l'ordre du tour, avec leur raison (dépôt tenu, plan illisible) ; `plein` : ses runs atteignent le plafond par dépôt (L1096). */
  skipped: { project: string; reason: string; plein?: true }[];
  /** Lots en cours qui ne sont pas à relancer (run fini, commits : en revue ou en livraison), avec leur raison (« attend la revue… »). */
  waiting: { project: string; lot: string; reason: string }[];
  /** La disponibilité des machines lue pour le lot rendu (clé `lancement:`) ; absente sans la clé ou sans lot à lancer. */
  machine?: Disponibilite;
  /** L930 : les projets du tour dans l'ordre priority:, avec leur dossier ; la garde de cadence run y situe son dépôt par rapport au lot rendu. */
  order: { project: string; dir: string }[];
  /** L1020 : les machines de la clé `moteur:` dont l'état n'a pu être lu, avec la cause ; absent quand toutes l'ont été (ou sans la clé). */
  illisibles?: string[];
  /** L1303 (#105) : les lots prêts que le moteur (clé `moteur:`) ne tirera pas, et pourquoi ; absent sans la clé, ou sans un tel lot. */
  horsMoteur?: LotHorsMoteur[];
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
function doingLots(x: OpenRepo, home: string, now: Date): { resume: Lot[]; waiting: { lot: string; reason: string }[] } {
  const root = gitRoot(x.dir) ?? resolve(x.dir);
  const started = startedElsewhere(root, home);
  const all = x.plan.lots().filter((l) => l.status === 'doing' && !started.has(l.id));
  // L1096 : un lot qui tourne dans le dépôt (run délégué, lot lancé par le moteur) n'est pas à reprendre : dit une fois (un lot que le filtre
  // des runs distants écarte — en cours au dernier relevé d'une machine illisible — l'est déjà, avec sa raison)
  const runningHere = all.flatMap((l) => {
    const r = x.ecarte(l) ? undefined : tourne(l, x.parallel);
    return r ? [{ lot: l.id, reason: `${l.id} tourne : ${r.quoi}` }] : [];
  });
  const doing = all.filter((l) => !excluded(l, x));
  // L933 : un lot d'un plan à états projetés dont l'état n'est pas « en cours » (teste, bloque) n'est pas à reprendre, run ou pas
  const elsewhere = doing.flatMap((l) => {
    const state = otherState(x.plan, l);
    return state === null ? [] : [{ lot: l.id, reason: `${l.id} à l'état « ${state} », pas en cours : ni à reprendre ni à relancer` }];
  }).concat(runningHere);
  const enCours = doing.filter((l) => otherState(x.plan, l) === null);
  // revue L1096 (majeur 4) : un run du dépôt sans lot connu sert peut-être l'un d'eux ; aucun n'est repris tant qu'il tourne
  const inconnu = sansLot(x.parallel);
  if (inconnu) {
    const pasRepris = enCours.map((l) => ({ lot: l.id, reason: `${l.id} en cours, pas repris : ${inconnu.quoi} tourne dans le dépôt sans lot connu, peut-être le sien` }));
    return { resume: [], waiting: [...elsewhere, ...pasRepris] };
  }
  const candidates = enCours;
  if (!candidates.length) return { resume: [], waiting: elsewhere };
  const runs = runsOf(x, root);
  const sansRun = candidates.filter((l) => !runs.has(l.id));
  const commits = sansRun.length ? workByLotId(x.plan, root, sansRun.map((l) => l.id)) : new Map<string, unknown[]>();
  // seconde revue L1231 (défaut 2) : un correctif commité après la revue d'un lot au run intégré attend la sienne
  const integres = candidates.filter((l) => { const r = runs.get(l.id); return r?.etat === 'integre' && !r.clos && !r.sansSession; });
  const nonRevu = nonRevus(x.plan, root, integres.map((l) => l.id));
  const why = candidates.map((l) => ({
    lot: l, reason: waitingReason(l, runs.get(l.id), commits.get(l.id)?.length ?? 0, { root, now }, nonRevu.get(l.id) ?? []),
  }));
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

/**
 * Pourquoi un lot en cours n'est pas à relancer (son dernier run, sinon ses commits de travail), ou null : ni run ni commit, à reprendre.
 * L1231 (#90) : un run intégré sans revue postérieure dit « en revue depuis HH:MM », relu depuis le verdict dit quoi faire (`enRevueIntegre`).
 */
function waitingReason(lot: Lot, run: LastRun | undefined, commits: number, at: { root: string; now: Date }, nonRevu: string[]): string | null {
  const id = lot.id;
  if (run) {
    const enRevue = enRevueIntegre(lot, run, at, nonRevu);
    if (enRevue) return enRevue;
    const state = run.etat === 'integre' ? 'intégré' : run.fini ? `rendu au lead (${run.etat})` : `en ${run.etat}, se reprend par ce run`;
    return `${id} attend la revue (run ${run.id} ${state})`;
  }
  return commits ? `${id} attend la revue (${commits} commit${commits > 1 ? 's' : ''}, sans run)` : null;
}

/** Les commits de travail des lots `ids` (ni plan seul, ni version, ni acquittés), d'un seul `git log` ; git illisible : aucun. */
function workByLotId(plan: Plan, root: string, ids: string[]): Map<string, unknown[]> {
  try {
    return workByLot(plan, root, linkCommits(plan.lots(), planCommits(plan, root), plan.refs), ids);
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
 * `distants` : les runs des autres machines déjà lus (lead tour, L1226), pour ne pas interroger les machines deux fois.
 */
export function suivant(parent: string, today: Day, o: { cap: number; env: NodeJS.ProcessEnv; now: Date; depth?: number; entries?: TourEntry[]; distants?: RunsDistants | null }): Suivant {
  const lu = avecDistants(parent, today, o);
  const s = lu.next ? { ...lu, next: avecReserve(lu.next, reserveDepuis(parent)) } : lu;
  // La disponibilité des machines décide le lancement, après le plafond (garde-fou) ; les sondes ne sont lues que s'il y a un lot à lancer
  if (!s.next) return s;
  const permises = affiniteDepuis(parent)(s.next.project);
  const d = disponibilite(parent, o.env, { home: cadenceHome(), now: o.now }, permises);
  if (!d) return s;
  // L1121 : aucune machine du projet n'est sondée — aucune à nommer, et le lot ne peut pas attendre des seuils que personne ne mesure
  if (!d.erreur && permises && !d.machines.some((m) => permises.includes(m.id))) return { ...s, machine: d };
  if (d.choix) return { ...s, next: { ...s.next, machine: d.choix }, machine: d };
  return { ...s, next: null, reason: `attendre, ${raisonAttente(d, permises)} (${s.next.project}:${s.next.lot} attend)`, machine: d };
}

/** Le lot `n`, avec les machines auxquelles son projet est réservé quand il ne se lance pas d'ici (L1121). */
function avecReserve<N extends NextLot>(n: N, reserve: ReturnType<typeof reserveDepuis>): N {
  const machines = reserve(n.project);
  return machines ? { ...n, reserve: machines } : n;
}

/**
 * L1020 : le tirage de `cadence suivant` avec les runs des autres machines (clé `moteur:`, `runsDistants`) : un run distant compte au plafond
 * de son dépôt comme un run du registre (L1096) et son lot n'est pas tiré, un lot vu fini ailleurs attend d'être récupéré, et une machine
 * illisible empêche de proposer un lot à reprendre. Sans la clé : le tirage seul, au plafond par défaut.
 */
function avecDistants(parent: string, today: Day, o: Omit<Tirage, 'ailleurs' | 'ecarte' | 'parDepot'> & { distants?: RunsDistants | null }): Suivant {
  const entries = o.entries ?? leadTourEntries(parent, today, undefined, o.depth, 'tirage');
  const parDepot = parDepotDepuis(parent);
  const d = o.distants !== undefined ? o.distants : runsDistants(parent, entries, { env: o.env, now: o.now, home: cadenceHome() });
  if (!d) return prochainLot(parent, today, { ...o, entries, parDepot });
  const f = filtreDistant(d);
  const s = prochainLot(parent, today, { ...o, entries, parDepot, ailleurs: d.ailleurs, ecarte: f.ecarte });
  const waiting = [...s.waiting, ...f.ecartes.values()];
  const horsMoteur = lotsHorsMoteur(parent, entries, d, { home: cadenceHome(), attendent: waiting });
  return { ...s, waiting, ...(d.illisibles.length ? { illisibles: d.illisibles } : {}), ...(horsMoteur.length ? { horsMoteur } : {}) };
}

/**
 * Ce que le moteur de lots (L1081) ajoute au calcul : `ailleurs`, les runs hors du registre local de chaque projet du tour (run délégué sur une
 * autre machine, lot lancé à l'instant), qui comptent au plafond `parDepot` avec ceux du registre (L1096) ; `ecarte`, un lot que le moteur ne
 * tire pas (déjà lancé, refusé deux fois, lot de banc, travail dans un autre dépôt, machine hors de l'affinité du projet) ; `cap` à l'infini :
 * les places des machines déclarées remplacent le plafond de sessions.
 */
interface Tirage {
  cap: number;
  env: NodeJS.ProcessEnv;
  now: Date;
  depth?: number;
  entries?: TourEntry[];
  ailleurs?: Ailleurs;
  /** L1096 : runs au plus par dépôt (`moteur.parDepot`, 2 sans la clé) ; absent : 2. */
  parDepot?: number;
  ecarte?: (project: string, lot: Lot) => boolean;
}

/** Le prochain lot dans l'ordre, sans regarder les machines (le calcul de `cadence suivant` sans `lancement:`, et celui du moteur de lots). */
export function prochainLot(parent: string, today: Day, o: Tirage): Suivant {
  const t = ouvrir(parent, today, o);
  if ('done' in t) return t.done;
  const first = t.ordre.next();
  return first.done ? { next: null, reason: t.rien(), ...t.rest } : { next: first.value, ...t.rest };
}

/**
 * Le tirage ouvert : les dépôts lus, et `ordre`, l'itérateur des lots dans l'ordre où `prochainLot` les rendrait l'un après l'autre ; `rest` (créneaux,
 * projets sautés, lots qui attendent, ordre des projets) se remplit à mesure que l'itérateur avance. `done` : rien à tirer avant tout lot (aucun projet,
 * créneaux pleins).
 */
function ouvrir(parent: string, today: Day, o: Tirage): { done: Suivant } | { ordre: Generator<NextLot>; rest: Omit<Suivant, 'next' | 'reason'>; rien: () => string } {
  const home = cadenceHome();
  const free = freeSlots(o.cap, outsideSessions(home, o.now));
  const slots = { free, cap: o.cap };
  const entries = o.entries ?? leadTourEntries(parent, today, undefined, o.depth, 'tirage');
  const order = entries.flatMap((e) => (e.dir ? [{ project: e.row.project, dir: e.dir }] : []));
  if (!order.length) return { done: { next: null, reason: `aucun projet sous ${parent}`, slots, skipped: [], waiting: [], order } };
  if (free <= 0) return { done: { next: null, reason: `créneaux pleins, ${free} libre sur ${o.cap}`, slots, skipped: [], waiting: [], order } };
  const { open, skipped } = openRepos(entries, { ...o, today }, home);
  const waiting: Suivant['waiting'] = [];
  const rien = () => (skipped.length ? 'aucun lot tirable aux ressources libres dans un dépôt libre' : 'aucun lot tirable aux ressources libres');
  // L1211 : les lots qui tournent ailleurs tiennent leurs ressources, dans leur dépôt comme dans ceux qui les partagent
  const enCours = enCoursParDepot(o.ailleurs, (projet) => order.find((x) => x.project === projet)?.dir);
  return { ordre: lotsDansLOrdre(open, home, waiting, enCours, { today, now: o.now, projects: projetsVoisins(parent, order.map((x) => ({ dir: x.dir, name: x.project }))) }), rest: { slots, skipped, waiting, order }, rien };
}

/**
 * Les lots tirables des dépôts ouverts, dans l'ordre du tirage : les lots en cours sans run ni commit (ordre des projets), puis les lots en tête
 * des tirables (validés par l'humain, ou leur `apres:` passé), puis les autres tirables, projet par projet. Paresseux : un dépôt n'est lu (runs,
 * commits, revues) qu'au moment où l'ordre l'atteint, et `waiting` reçoit ce qu'il écarte à ce moment-là. L1107 : un lot rendu en tête n'est pas
 * rendu une seconde fois parmi les tirables ; le doublon se juge par dépôt et par lot, jamais par « projet:lot » (deux projets homonymes sous des
 * dossiers différents gardent chacun leurs lots).
 */
function* lotsDansLOrdre(
  open: OpenRepo[], home: string, waiting: Suivant['waiting'], enCours: Map<string, Set<string>>, { today, now, projects }: { today: Day; now: Date; projects: string[] },
): Generator<NextLot> {
  // L1129 : les lots `ls` sans ceux qui nomment un lot encore ouvert (titre, `after:` du plan relu), dits dans `waiting`
  const sansPrealable = (x: OpenRepo, ls: Lot[]): Lot[] => {
    const p: PlanDuTirage = { lots: x.plan.lots(), refs: x.plan.refs, today, project: x.project, projects };
    return ls.filter((l) => {
      const reason = lotPrealable(l, p);
      if (reason) waiting.push({ project: x.project, lot: l.id, reason });
      return !reason;
    });
  };
  const lot = (x: OpenRepo, l: Pick<Lot, 'id' | 'title'> & { uses?: string[] }, kind: NextLot['kind'], head?: string): NextLot => ({
    project: x.project, lot: l.id, title: l.title, kind, dir: x.dir, ...(head ? { head } : {}),
    ...(x.parallel?.running.length ? { beside: x.parallel.running.map((r) => lotsDits(r) || r.quoi) } : {}), ...(l.uses?.length ? { uses: l.uses } : {}),
  });
  for (const x of open) {
    const d = doingLots(x, home, now);
    waiting.push(...d.waiting.map((w) => ({ project: x.project, ...w })));
    for (const l of sansPrealable(x, d.resume)) yield lot(x, l, 'en cours');
  }
  // Les lots tirables d'un dépôt, lus une fois au premier besoin : sans ceux que le tirage écarte, ni (L1094) ceux rendus en attente de revue, dits dans `waiting`
  const candidates = new Map<OpenRepo, FreeLot[]>();
  // revue L1107 : ce que les plans relus tiennent (ressources des lots doing, lots démarrés hors du plan), lu une fois par tirage au premier besoin
  let pris: Taken | undefined;
  const drawable = (x: OpenRepo): FreeLot[] => {
    const known = candidates.get(x);
    if (known) return known;
    const byId = new Map(x.plan.lots().map((l) => [l.id, l]));
    // revue L1094 : la liste des tirables vient du tour (`entries`, parfois calculé plus tôt) ; le plan relu à l'ouverture du dépôt décide — un lot
    // passé `done` (ou repris, abandonné) entre les deux n'est plus neuf. Revue L1107 : il décide aussi des ressources — un lot qui prend depuis une
    // ressource qu'un autre lot passé en cours tient n'est plus libre, et ses `uses` sont ceux du plan relu, pas ceux du tour. L1290 : un lot
    // récurrent dont le passage vient d'être clos attend son échéance
    const todo = sansPrealable(x, x.free.flatMap((f): Lot[] => {
      const l = byId.get(f.id);
      return l?.status === 'todo' && !isDormant(l, today) && !excluded(l, x) ? [l] : [];
    }));
    if (todo.length) pris ??= taken(open.map((o) => o.dir), home, enCours);
    const free = todo.filter((l) => !takenLot(pris!, x.dir, l))
      .map((l): FreeLot => ({ id: l.id, title: l.title, ...(l.uses?.length ? { uses: l.uses } : {}) }));
    const root = gitRoot(x.dir) ?? resolve(x.dir);
    const review = free.length ? inReview(x.plan, root, free.map((f) => f.id), runsOf(x, root), now) : new Map<string, string>();
    waiting.push(...[...review].map(([id, reason]) => ({ project: x.project, lot: id, reason })));
    const out = free.filter((f) => !review.has(f.id));
    candidates.set(x, out);
    return out;
  };
  // Un lot en tête des tirables (validé par l'humain, ou son apres: passé) passe avant les lots neufs de tous les projets, dans l'ordre du tour
  for (const x of open) for (const f of drawable(x)) if (x.head.has(f.id)) yield lot(x, f, 'neuf', x.head.get(f.id));
  // L1096 : un lot neuf va d'abord à un dépôt où rien ne tourne, puis à côté des runs d'un autre, chacun dans l'ordre du tour
  const libresDabord = [...open.filter((y) => !y.parallel), ...open.filter((y) => y.parallel)];
  for (const x of libresDabord) for (const f of drawable(x)) if (!x.head.has(f.id)) yield lot(x, f, 'neuf');
}

/** L1107 : `cadence suivant --tous` — tous les lots tirables, dans l'ordre du tirage et avec ses filtres ; la forme JSON est stable (`TOUS_VERSION`). */
interface Tous extends Omit<Suivant, 'next' | 'machine'> {
  /** La version de la forme JSON : elle ne change que si un champ est retiré ou change de sens (un champ ajouté la garde). */
  version: typeof TOUS_VERSION;
  /** Les lots dans l'ordre où `cadence suivant` les rendrait l'un après l'autre ; le premier est son `next` (sans la machine). Vide : `reason` dit pourquoi. */
  lots: (NextLot & { rang: number })[];
}

const TOUS_VERSION = 1;

/**
 * L1107 : tous les lots tirables depuis `parent`, pour un script hors du paquet (le moteur des lots d'un dossier parent) qui veut le 2e lot quand
 * le 1er est pris, sans importer `dist/` : même tour, mêmes dépôts tenus, mêmes filtres (« à décider », porte.continue, en revue, runs des autres
 * machines de la clé `moteur:`) que `cadence suivant`. `project` : seulement les lots de ce projet (le tour et l'ordre restent ceux du dossier).
 * La machine (clé `lancement:`) n'est pas choisie : la liste dit quoi lancer, pas où. Rien n'est écrit ; c'est un instantané, à relire après un lancement.
 */
export function tousLesLots(parent: string, today: Day, o: Omit<Tirage, 'ailleurs' | 'ecarte' | 'parDepot'> & { project?: string }): Tous {
  const entries = o.entries ?? leadTourEntries(parent, today, undefined, o.depth, 'tirage');
  const d = runsDistants(parent, entries, { env: o.env, now: o.now, home: cadenceHome() });
  const f = d ? filtreDistant(d) : null;
  const t = ouvrir(parent, today, { ...o, entries, parDepot: parDepotDepuis(parent), ...(d && f ? { ailleurs: d.ailleurs, ecarte: f.ecarte } : {}) });
  const base = 'done' in t ? { ...t.done, lots: [] as NextLot[] } : { ...t.rest, lots: [...t.ordre] };
  const du = <X extends { project: string }>(xs: X[]): X[] => (o.project === undefined ? xs : xs.filter((x) => x.project === o.project));
  const reserve = reserveDepuis(parent);
  const lots = du(base.lots).map((l, i) => avecReserve({ rang: i + 1, ...l }, reserve));
  const skipped = du(base.skipped);
  const reason = lots.length ? undefined : 'done' in t ? t.done.reason : rienDuProjet(o.project, { ...base, skipped }) ?? t.rien();
  const waiting = du([...base.waiting, ...(f ? f.ecartes.values() : [])]);
  const horsMoteur = d ? du(lotsHorsMoteur(parent, entries, d, { home: cadenceHome(), attendent: waiting })) : [];
  return {
    version: TOUS_VERSION, lots, ...(reason ? { reason } : {}), slots: base.slots, skipped,
    waiting, order: base.order, ...(d?.illisibles.length ? { illisibles: d.illisibles } : {}), ...(horsMoteur.length ? { horsMoteur } : {}),
  };
}

/**
 * Pourquoi `--project` ne rend aucun lot : projet inconnu du tour, projet sauté (sa raison), ou aucun lot tirable ; null sans `--project`.
 * `b.skipped` est déjà réduit au projet ; le tour nomme un projet par son chemin depuis le dossier (`g1/app`, `g2/app`) : deux projets du tour
 * n'ont jamais le même nom (revue L1107, mineur 3 non reproduit).
 */
function rienDuProjet(project: string | undefined, b: Pick<Suivant, 'skipped' | 'order'>): string | null {
  if (project === undefined) return null;
  if (!b.order.some((x) => x.project === project)) return `projet inconnu du tour : ${project}`;
  const sauté = b.skipped[0];
  return sauté ? `${project} sauté : ${sauté.reason}` : `aucun lot tirable du projet ${project}`;
}

/** La sortie texte de `cadence suivant --tous` : une ligne par lot, rang d'abord, ou « rien » avec la raison ; puis sautés et lots qui attendent. */
export function tousLines(t: Tous): string[] {
  const lines = t.lots.length
    ? t.lots.map((l) => {
      const extra = `${l.beside ? ` · ${besideText(l.beside)}` : ''}${l.uses ? ` · ressources ${l.uses.join(', ')}` : ''}${reserveText(l)}`;
      return `${l.rang}. ${l.project}:${l.lot} · ${truncate(l.title, TITLE_MAX)} · ${kindText(l)}${extra}`;
    })
    : [`rien : ${t.reason}`];
  return [...lines, `créneaux libres ${t.slots.free} sur ${t.slots.cap}`, ...ecartesLines(t)];
}

/** Revue L1107 : le genre d'un lot rendu, le même texte pour `cadence suivant` et `--tous`. */
const kindText = (n: NextLot): string => (n.kind === 'en cours' ? 'en cours sans run ni commit : à reprendre' : n.head ? `neuf, en tête : ${n.head}` : 'neuf');

/** Revue L1107 : les lignes des projets sautés, des lots qui attendent et des machines illisibles, les mêmes pour `cadence suivant` et `--tous`. */
const ecartesLines = (s: Pick<Suivant, 'skipped' | 'waiting' | 'illisibles' | 'horsMoteur'>): string[] => [
  ...s.skipped.map((k) => `  sauté ${k.project} : ${k.reason}`), ...s.waiting.map((w) => `  pas à relancer ${w.project}:${w.reason}`),
  ...(s.illisibles ?? []).map((m) => `  machine ${m} : aucun lot en cours proposé à reprendre`), ...lignesHorsMoteur(s.horsMoteur),
];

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
  /** L892, L1096 : les runs du dépôt, sous son plafond ; un lot qui y tourne, ou dont les fichiers déclarés recoupent les leurs, n'est pas tiré. */
  parallel?: Parallel;
  /** Le dernier run de chaque lot du dépôt, lu au premier besoin et une seule fois par tirage (seconde revue L1094 : il l'était deux fois). */
  lastRuns?: ReturnType<typeof lastRunByLot>;
}

/** Le dernier run de chaque lot du dépôt ouvert, lu une fois par tirage ; sans ceux d'un passage clos d'un lot récurrent (L1290). */
function runsOf(x: OpenRepo, root: string): ReturnType<typeof lastRunByLot> {
  x.lastRuns ??= runsOfThisPass(lastRunByLot(root), x.plan.lots());
  return x.lastRuns;
}

/** Les projets du tour, dans son ordre, partagés entre dépôts libres et projets sautés (dépôt tenu, plan illisible) avec leur raison. */
function openRepos(entries: TourEntry[], o: Pick<Tirage, 'env' | 'now' | 'ailleurs' | 'parDepot' | 'ecarte'> & { today: Day }, home: string): { open: OpenRepo[]; skipped: Suivant['skipped'] } {
  const open: OpenRepo[] = [];
  const skipped: Suivant['skipped'] = [];
  for (const { dir, row, prets } of entries) {
    if (!dir) continue; // ligne d'erreur du cadence.yaml du dossier : l'ordre retombe sur l'alphabétique, le tour la dit
    const held = row.error ? { runs: [] } : repoHold(dir, o.env, o.now, home);
    if ('reason' in held) {
      skipped.push({ project: row.project, reason: `dépôt tenu : ${held.reason}` });
      continue;
    }
    // L1096 : les runs du registre et ceux d'ailleurs comptent ensemble, une fois chacun ; sous le plafond, le dépôt reste ouvert à côté d'eux
    const runs = unir(held.runs, o.ailleurs?.get(row.project) ?? []);
    const plein = pleinTexte(runs, o.parDepot ?? PAR_DEPOT_DEFAUT);
    const x = plein ? null : openRepo(dir, row, runs, { ...o, prets });
    if (x === null) skipped.push({ project: row.project, reason: `dépôt tenu : ${plein}`, plein: true });
    else if (typeof x === 'string') skipped.push({ project: row.project, reason: x });
    else open.push(x);
  }
  return { open, skipped };
}

/** Le plafond par dépôt d'un tirage qui ne le dit pas (celui de `moteur.parDepot` sans la clé). */
const PAR_DEPOT_DEFAUT = 2;

type OuvrirOpts = Pick<Tirage, 'ecarte'> & Pick<TourEntry, 'prets'> & { today: Day };
/** Le projet ouvert au tirage, à côté de ses runs (`runs`, L892, L1096) s'il en a, ou la raison pour laquelle il est sauté. */
function openRepo(dir: string, row: TourEntry['row'], runs: Parameters<typeof parallelOf>[0], o: OuvrirOpts): OpenRepo | string {
  try {
    if (row.error) throw new Error(row.error);
    const plan = planLoader(gitRoot(dir) ?? dir)();
    const parallel = runs.length ? parallelOf(runs, plan) : undefined;
    return {
      // L1231 : les prêts d'avant le retrait des lots en revue, rejugés par `inReview` sur le plan relu (raison dite, revue récente prise en compte)
      project: row.project, dir, plan, free: o.prets ?? row.free ?? [],
      head: tetes(row, plan, o.today), setting: drawSetting(dir),
      ecarte: (lot) => o.ecarte?.(row.project, lot) ?? false, ...(parallel ? { parallel } : {}),
    };
  } catch (err) {
    if (err instanceof PorteRefusee) return porteRefuseeTexte(err.refus);
    return `plan illisible : ${(err as Error).message.split('\n')[0]}`;
  }
}

/**
 * Les lots en tête du projet, id → pourquoi : ceux du tour (`row.head`), et — seconde revue L1231 (défaut 3) — ceux que le tour a retirés en revue
 * (`row.enRevue`), jugés en tête sur le plan relu (`headOf`) : rendus tirables par une revue notée après le tour, ils gardent leur rang, au lieu
 * de passer derrière un lot en tête depuis moins longtemps (L1, en tête depuis le 14, tiré après L2, en tête depuis le 15).
 */
function tetes(row: TourEntry['row'], plan: Plan, today: Day): Map<string, string> {
  const head = new Map((row.head ?? []).map((h) => [h.id, h.why]));
  if (!row.enRevue?.length) return head;
  const lots = plan.lots();
  const byId = new Map(lots.map((l) => [l.id, l]));
  for (const e of row.enRevue) {
    const l = byId.get(e.id);
    const h = l && !head.has(l.id) ? headOf(l, byId, today) : null;
    if (h) head.set(e.id, h.why);
  }
  return head;
}

/** La ligne du tour : « prochain dans l'ordre : projet:lot titre (en cours sans run ni commit : à reprendre) », ou « rien (raison) ». */
export function suivantLine(s: Suivant): string {
  if (!s.next) return `prochain dans l'ordre : rien (${s.reason})`;
  return `prochain dans l'ordre : ${s.next.project}:${s.next.lot} ${truncate(s.next.title, TITLE_MAX)}${nextNote(s.next)}${s.next.machine ? ` · sur ${s.next.machine}` : ''}${reserveText(s.next)}`;
}

/** L1121 : « à lancer sur dark seulement » ; vide pour un lot lançable ici. */
const reserveText = (n: NextLot): string => (n.reserve ? ` · à lancer sur ${n.reserve.join(' ou ')} seulement (moteur.affinite)` : '');

/** La parenthèse de la ligne du tour : lot en cours à reprendre, ou lot en tête et pourquoi. */
const nextNote = (n: NextLot): string =>
  (n.kind === 'en cours' ? ' (en cours sans run ni commit : à reprendre)' : n.head ? ` (en tête : ${n.head})` : '') + (n.beside ? ` (${besideText(n.beside)})` : '');

/** « à côté du run de L1 » : le lot part dans un dépôt où tournent déjà ces runs (L892 ; L1096 : fichiers déclarés disjoints, ou non déclarés d'un côté). */
const besideText = (lots: string[]): string => `à côté du run de ${lots.join(', ')}`;

/** La sortie texte de `cadence suivant` : le lot ou « rien », puis une ligne par projet sauté et par lot en cours qui attend sa revue. */
export function suivantLines(s: Suivant): string[] {
  const head = s.next
    ? `${s.next.project}:${s.next.lot} · ${truncate(s.next.title, TITLE_MAX)} · ${kindText(s.next)}${s.next.beside ? ` · ${besideText(s.next.beside)}` : ''}`
      + ` · créneaux libres ${s.slots.free} sur ${s.slots.cap}`
    : `rien : ${s.reason} · créneaux libres ${s.slots.free} sur ${s.slots.cap}`;
  return [
    `${head}${s.next?.machine ? ` · sur ${s.next.machine}` : ''}${s.next ? reserveText(s.next) : ''}`, ...(s.machine ? machineLines(s.machine) : []), ...ecartesLines(s),
  ];
}
