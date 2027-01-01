import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { audit, reglagesAudit, gateWaiting, isNonConformingVerdict, nextUp, planCommits, workByLot } from '../plan/audit.js';
import { PLAN_DEFAULT, PLAN_LEGACY, planLoader, readPlanConfig } from '../plan/plan-config.js';
import { diffDays, type Day } from '../dates.js';
import { localRepoNotes } from '../repo/local-task.js';
import { gitRoot, repoStatus } from '../git.js';
import { linkCommits } from '../plan/link.js';
import { commitCount, lastActivity, lockStatus } from '../session/session.js';
import { isObject, readYamlFile, readYamlKey } from '../config/yaml-keys.js';
import { isOpen, RafError, type Lot } from '../plan/plan.js';
import { isRecurring } from '../plan/recurring.js';
import { dueOf, tourDueLines, type DueRow } from './tour-dus.js';
import { decisionPending, priorityRank, readPriority } from './tirage.js';
import { apresWaiting, HEAD_WAIT_DAYS, headOf, headWait } from '../plan/apres.js';
import { readNext, sharedStateDir, stateDir } from '../session/state.js';
import { freeLine, readyFree, type DepotPlein, type FreeLot } from '../plan/ready-free.js';
import { cadenceHome } from '../registre/registry.js';
import { startedElsewhere, withStarted } from '../plan/started-elsewhere.js';
import { staleNotes, staleText } from '../plan/stale-notes.js';
import { ciGapsField, ciParityText, type CiGap } from '../porte/ci-parity.js';
import { docChamp, type DocManque } from '../docsync/doc-projet.js';
import { noTestGate, noTestText, type NoTestGate } from '../porte/no-test.js';
import { slowGateField, type SlowGate } from '../porte/porte-lente.js';
import { unpublishedField, unpublishedLine, type Unpublished } from '../release/unpublished.js';
import { reviewAdviceField, type ReviewAdvice } from '../review/review-advice.js';
import { maquettesClosesSansLot } from '../ref/maquette-close.js';
import { enRevueCourt, horsRevue, type LotEnRevue } from './en-revue.js';
import { lotPrealable, type PlanDuTirage } from './prealable.js';
import { KEPT_TITLE, UNDECIDED_BRANCH_HOURS, ageText, branchStaleness, keptLine, keptTrees, staleRefusal, type KeptTree } from '../porte/worktree.js';

/** Le bloc `lead:` du cadence.yaml du dossier parent (absent = `undefined`) ; un `lead` qui n'est pas une table est refusé en nommant `key`. */
export function readLeadBlock(parent: string, key: string, expected: string): { file: string; block: Record<string, unknown> } | undefined {
  const file = join(parent, 'cadence.yaml');
  const l = readYamlKey(file, 'lead');
  if (l == null) return undefined;
  if (typeof l !== 'object' || Array.isArray(l)) throw new RafError(`${file} : ${key} doit être ${expected}`);
  return { file, block: l as Record<string, unknown> };
}

/**
 * Clé `lead.ux` du cadence.yaml du dossier parent : qui pose le verdict UX (`raf ux`) d'un lot visible. `human` (défaut) : l'humain ; `lead` : le
 * lead, l'humain n'étant consulté qu'en cas de doute.
 */
export function readLeadUx(parent: string): 'lead' | 'human' {
  const found = readLeadBlock(parent, 'lead.ux', '« lead » ou « human »');
  const ux = found?.block.ux;
  if (ux == null) return 'human';
  if (ux !== 'lead' && ux !== 'human') throw new RafError(`${found!.file} : lead.ux doit être « lead » ou « human »`);
  return ux;
}

/**
 * Clé `lead.chain` du cadence.yaml du dossier parent : le lead enchaîne-t-il sans attendre l'humain. `on` (défaut) : les trois propositions du tour
 * sont lancées sans attendre, aucun créneau vide, une question de run réversible et sourcée est tranchée par le lead ; `off` : le tour s'arrête et
 * attend la priorité. YAML lit `on`/`off` nus comme des textes (YAML 1.2), `true`/`false` sont acceptés aussi.
 */
export function readLeadChain(parent: string): 'on' | 'off' {
  const found = readLeadBlock(parent, 'lead.chain', '« on » ou « off »');
  const c = found?.block.chain;
  if (c == null) return 'on';
  if (c === 'on' || c === true) return 'on';
  if (c === 'off' || c === false) return 'off';
  throw new RafError(`${found!.file} : lead.chain doit être « on » ou « off », pas ${JSON.stringify(c)}`);
}

/**
 * Clé `lead.salon` (L1167, D-66) : `on`, la session du lead ne fait que discuter, décider et trancher, et lit `cadence lead tour --court` ; les gestes
 * (revue, intégration, push, livraison, lecture d'un rapport entier) restent au moteur. `off` (défaut) : le lead d'avant. `true`/`false` acceptés.
 */
export function readLeadSalon(parent: string): 'on' | 'off' {
  const found = readLeadBlock(parent, 'lead.salon', '« on » ou « off »');
  const c = found?.block.salon;
  if (c == null || c === 'off' || c === false) return 'off';
  if (c === 'on' || c === true) return 'on';
  throw new RafError(`${found!.file} : lead.salon doit être « on » ou « off », pas ${JSON.stringify(c)}`);
}

/**
 * Une valeur refusée d'un réglage `lead.<key>` (`chain`, `ux`), en ligne d'erreur du tour ; une autre erreur (yaml
 * illisible) a déjà la sienne en tête de tour.
 */
function settingLine(key: string, read: () => string | undefined): string[] {
  try {
    const line = read();
    return line ? [line] : [];
  } catch (e) {
    const msg = (e as Error).message;
    return new RegExp(`lead\\.${key}`).test(msg) ? [`cadence.yaml · ✗ erreur : ${msg.replace(/^.*cadence\.yaml : /, '')}`] : [];
  }
}

/**
 * Les lignes de réglage du lead à la fin de `lead tour` : `lead.chain` toujours, puis `lead.salon` quand il vaut `on`, puis `lead.ux` quand il vaut
 * `lead`, en dernière ligne.
 */
export function tourSettingsLines(parent: string): string[] {
  return [
    ...settingLine('chain', () => (readLeadChain(parent) === 'on'
      ? 'enchaînement : on (lead.chain ; les trois propositions sont lancées d\'emblée, aucun créneau vide, une question réversible et sourcée est tranchée par le lead)'
      : 'enchaînement : off (lead.chain ; le tour s\'arrête et attend la priorité de l\'humain)')),
    ...settingLine('salon', () => (readLeadSalon(parent) === 'on'
      ? 'salon : on (lead.salon ; la session du lead discute, décide et tranche, les gestes restent au moteur ; son tour : cadence lead tour --court)'
      : undefined)),
    ...settingLine('ux', () => (readLeadUx(parent) === 'lead' ? 'verdict UX : lead (le lead pose raf ux d\'après le rapport du ux-reviewer et les captures ; l\'humain n\'est consulté qu\'en cas de doute)' : undefined)),
  ];
}

/**
 * Le dossier du lead pour `start` : `start` ou le premier parent dont le cadence.yaml porte la clé `lead:` ou `priority:` ; aucun ne la porte (ou un
 * yaml illisible en chemin) = `start` lui-même.
 */
export function findLeadDir(start: string): string {
  for (let dir = start; ; dir = dirname(dir)) {
    const file = join(dir, 'cadence.yaml');
    if (existsSync(file)) {
      try {
        const raw = readYamlFile(file);
        if (isObject(raw) && ('lead' in raw || 'priority' in raw)) return dir;
      } catch {
        // un yaml illisible n'est pas celui d'un lead qu'on puisse lire : on continue de remonter
      }
    }
    if (dirname(dir) === dir) return start;
  }
}

/** Seuil de contexte du lead quand `lead.contextThreshold` n'est pas posé. L938 (D-45) : 150k → 120k, des sessions lead plus courtes (198k en moyenne
 * au bilan d'usage du 27-11 : chaque appel relit tout le contexte du cache). */
const CONTEXT_THRESHOLD_DEFAULT = 120_000;

/**
 * Clé `lead.contextThreshold` du cadence.yaml du dossier : le nombre de tokens de contexte à partir duquel le lead ne lance plus de lot. En tokens et
 * non en % : 60 % d'une fenêtre de 1M valait 600k. Un entier ≥ 1, sinon refus.
 */
export function readLeadContextThreshold(parent: string): number {
  const found = readLeadBlock(parent, 'lead.contextThreshold', 'un entier ≥ 1 (tokens)');
  const t = found?.block.contextThreshold;
  if (t == null) return CONTEXT_THRESHOLD_DEFAULT;
  if (typeof t !== 'number' || !Number.isInteger(t) || t < 1) throw new RafError(`${found!.file} : lead.contextThreshold doit être un entier ≥ 1 (tokens), pas ${JSON.stringify(t)}`);
  return t;
}

/**
 * Clé `depth:` du cadence.yaml du dossier parent (issue #8), à côté de `priority:` : combien de niveaux `lead tour` parcourt (1 : sous-dossiers
 * directs, le défaut).
 */
export function readDepth(parent: string): number {
  const file = join(parent, 'cadence.yaml');
  const d = readYamlKey(file, 'depth');
  if (d == null) return 1;
  if (typeof d !== 'number' || !Number.isInteger(d) || d < 1) throw new RafError(`${file} : depth doit être un entier ≥ 1`);
  return d;
}

const NOTES_MAX = 120;
export const TITLE_MAX = 60;
/** Au-delà de ce nombre de jours sans activité, un lot en cours est dit silencieux. */
const TOUR_IDLE = 3;
/** Un lot créé depuis moins de ce nombre de jours (aujourd'hui compris : 0 à 6 jours d'écart) compte parmi les « ajoutés cette semaine ». */
const ADDED_DAYS = 7;

/** Avancement du plan : lots faits / en cours / à faire, abandonnés et récurrents exclus ; `added7` = créés sur les 7 derniers jours. */
export interface TourProgress {
  done: number;
  doing: number;
  todo: number;
  added7: number;
}

/** Un lot non clos du tableau ou, dans un plan natif, une sous-tâche non close (`<lot>/<n>`, `parent` = le lot, jamais d'`after`). */
export interface TourLot {
  id: string;
  title: string;
  status: 'todo' | 'doing';
  /** Ids tels que le plan les écrit, clos ou inconnus compris : c'est au lecteur de dire s'ils sont satisfaits. */
  after: string[];
  /** Lot parent : `Lot.parent` d'un plan tenu par un autre outil, le lot lui-même pour une sous-tâche. */
  parent?: string;
  /** La revue de code du lot est posée au plan (`raf review`) : l'étape « revue posée » de la frise du panneau ; absent sans revue et d'une sous-tâche. */
  reviewed?: true;
  /** Le jour et l'issue de la revue de code (`ok` faux : verdict non conforme), pour la chaîne du panneau cadence ; absent sans revue. */
  review?: Issue;
  /** Le verdict UX du lot (`raf ux`), même forme ; absent sans verdict. */
  ux?: Issue;
  /** Le lot est visible (verdict UX attendu) ; absent sinon. */
  visible?: true;
  /** Le lot attend une décision humaine (« à décider », titre ou note, comme le tirage) ; `since` : la dernière note qui le dit, sinon la création. */
  decide?: { since?: Day };
  /**
   * La dernière note de QA du lot (note qui commence par « QA »), `ok` faux quand elle dit non conforme ou un bloquant (pas « 0 bloquant » ni « aucun
   * bloquant ») ; absent sans.
   */
  qa?: Issue;
}

/** L'issue d'une revue, d'un verdict UX ou d'une QA : son jour, conforme ou non. */
export interface Issue { date: Day; ok: boolean }

/** Une note de QA : son texte commence par « QA » (« QA conforme : … », « QA L84 : 2 bloquants ») ; la plus récente fait foi. */
const QA_NOTE = /^\s*QA\b/;
/**
 * Un bloquant nié ou compté zéro (« 0 bloquant », « aucun point bloquant », « non bloquant », « no blocking ») ne rend pas la QA ko : on l'efface
 * avant de chercher.
 */
const BLOCKER = String.raw`(?:bloquants?|blocking|blockers?)`;
const QA_NO_BLOCKER = [
  new RegExp(String.raw`\b(?:0|z[ée]ro|aucune?|sans|pas de)\s+(?:\p{L}+\s+)?${BLOCKER}`, 'giu'),
  new RegExp(String.raw`\b(?:non|no)[\s-]+${BLOCKER}`, 'giu'),
];
const QA_KO = /non[\s-]*conforme|not\s+compliant|bloquant|blocking|blocker/i;
const qaOk = (text: string): boolean => !QA_KO.test(QA_NO_BLOCKER.reduce((t, re) => t.replace(re, ' '), text));

/** Les champs du panneau cadence pour un lot de premier niveau (revue, UX, visible, décision, QA) ; chacun absent quand le plan ne dit rien. */
function chainFields(l: Lot): Pick<TourLot, 'review' | 'ux' | 'visible' | 'decide' | 'qa'> {
  const qa = l.notes.filter((n) => QA_NOTE.test(n.text)).at(-1);
  const decideNote = l.notes.filter((n) => /à décider/i.test(n.text)).at(-1);
  const since = decideNote?.date ?? l.created;
  return {
    ...(l.review ? { review: { date: l.review.date, ok: !isNonConformingVerdict(l.review.verdict) } } : {}),
    ...(l.ux ? { ux: { date: l.ux.date, ok: !isNonConformingVerdict(l.ux.verdict) } } : {}),
    ...(l.visible ? { visible: true as const } : {}),
    ...(decisionPending(l) ? { decide: since ? { since } : {} } : {}),
    ...(qa ? { qa: { date: qa.date, ok: qaOk(qa.text) } } : {}),
  };
}

export interface TourRow extends DueRow {
  project: string;
  /** Renseigné quand le projet n'a pas pu être lu : les autres champs sont alors vides. */
  error?: string;
  doing: { id: string; /** commits liés au lot, comme raf now (0 compris) */ commits: number; silentDays?: number; /** ni `started`, ni commit, ni note : le lot le plus silencieux */ noActivity?: true }[];
  drift: string[];
  notes: string[];
  /** Lots déjà finis que les notes de clôture citent (« L217 done le 24-10 ») ; absent quand aucune note n'est périmée. */
  staleNotes?: string[];
  next: { id: string; title: string; /** Le lot passe en tête des tirables (validé par l'humain, ou son `apres:` passé) ; absent sinon. */ head?: string } | null;
  /**
   * Les lots prêts en tête des tirables (validés par l'humain ou dont l'événement `apres:` est passé), dans l'ordre du tirage, avec depuis quand et
   * combien de jours ils attendent ; absent quand aucun.
   */
  head?: { id: string; title: string; why: string; since?: Day; days: number }[];
  /** Lots en attente d'une condition de tirage, ou (L1129) d'un lot encore ouvert que leur titre nomme ; absent quand aucun lot n'en porte. */
  waiting?: string[];
  /** Lots prêts dont aucune ressource (`uses:`) n'est prise par un lot en cours ; absent quand aucun n'est libre. */
  free?: FreeLot[];
  progress: TourProgress;
  /** Lots non clos hors récurrents, sous-tâches ouvertes de ces lots comprises ; absent d'une ligne en erreur. */
  lots?: TourLot[];
  /**
   * Lots clos (`done`, hors lots à échéance `every`) avec leur jour de clôture : le panneau des lots en tire les lots clos non livrés ; absent sans
   * lot clos daté.
   */
  closed?: { id: string; finished: Day; /** Le plan dit le lot livré (`delivered:`, ou un état de `plan.deliveredStatuses` d'un plan tenu par un autre outil) ; absent sinon. */ delivered?: true; /** Le jour de la livraison (`delivered.date`) ; absent sans. */ deliveredOn?: Day; /** La dernière note de QA (chainFields). */ qa?: Issue; /** Le lot est visible. */ visible?: true }[];
  /** « non commité », « non poussé », « livraison en cours » ; vide quand le dépôt est propre. */
  repo: string[];
  /** Worktrees de lot conservés d'avant 3.0.0 ; absent quand il n'y en a aucun. */
  worktrees?: KeptTree[];
  /**
   * Les gestes que le ⚠ de chaque branche gardée de plus de 48 h peut honnêtement proposer, par branche ; absent sans branche gardée avec des commits
   * non intégrés.
   */
  branchGestures?: Record<string, BranchGestures>;
  /** Le projet ne déclare pas `porte.test` : la porte ne jouera pas la suite ; absent quand il le déclare. */
  noTest?: NoTestGate;
  /** Ce qui manque à la documentation du projet (L1124) : `README`, `docs.sync` ; absent quand tout y est. */
  docManques?: DocManque[];
  /** L1293 : portes complètes de plus de 5 min de médiane sans `run.fastGate` ; absent avec la clé, ou sous 5 portes. */
  slowGate?: SlowGate;
  /** Commandes de test des workflows CI que la porte ne joue pas ; absent quand il n'y en a aucune. */
  ciGaps?: CiGap[];
  /** Lots `done` dont le travail est postérieur au dernier tag de version ; absent quand le dépôt ne publie pas ou que rien n'attend. */
  unpublished?: Unpublished;
  /** Lots en cours dont des commits attendent la revue de code, avec le modèle conseillé ; absent quand aucun n'attend. */
  reviewAdvice?: ReviewAdvice[];
  /**
   * L1231 (#90) : les lots (en cours ou prêts) dont le dernier run attend le lead — intégré sans revue postérieure, ou rendu (porte rouge, échec,
   * conflit…) sans être clos ; retirés du prochain et des tirables. Absent quand aucun.
   */
  enRevue?: LotEnRevue[];
}

const empty = (project: string): TourRow => ({
  project, doing: [], drift: [], notes: [], next: null, progress: { done: 0, doing: 0, todo: 0, added7: 0 }, repo: [],
});

/** Les lots non clos du plan, hors récurrents, chacun suivi de ses sous-tâches non closes ; celles d'un lot clos ou récurrent sortent avec lui. */
function openLots(lots: Lot[]): TourLot[] {
  return lots
    .filter((l) => isOpen(l.status) && !isRecurring(l))
    .flatMap((l): TourLot[] => [
      {
        id: l.id, title: l.title, status: l.status as 'todo' | 'doing', after: l.after,
        ...(l.parent ? { parent: l.parent } : {}), ...(l.review ? { reviewed: true as const } : {}), ...chainFields(l),
      },
      ...l.tasks
        .filter((t) => isOpen(t.status))
        .map((t): TourLot => ({ id: `${l.id}/${t.id}`, title: t.title, status: t.status as 'todo' | 'doing', after: [], parent: l.id })),
    ]);
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * Un dossier est un projet s'il porte .cadence/raf.yaml, ou un cadence.yaml avec `plan:` ; un docs/plan/raf.yaml hérité aussi, pour que sa ligne
 * dise le refus et `cadence migrate` plutôt que de taire le projet.
 */
export function isProject(dir: string): boolean {
  if (existsSync(join(dir, PLAN_DEFAULT)) || existsSync(join(dir, PLAN_LEGACY))) return true;
  const conf = join(dir, 'cadence.yaml');
  // Un seul stat ; effacé pendant le parcours (un voisin jetable, comme le worktree d'une porte) ou illisible, ce n'est pas un projet, ni une erreur du tour
  try { if (!statSync(conf).isFile()) return false; } catch { return false; }
  try {
    const c = readPlanConfig(conf);
    // Une clé qa: seule ne désigne aucun plan.
    return !!c && (!!c.path || Object.keys(c.settings).some((k) => k !== 'qaExpectations' && k !== 'qaWorstData'));
  } catch {
    return existsSync(conf); // un cadence.yaml illisible reste un projet : sa ligne dit l'erreur ; effacé entre-temps, il n'en est plus un
  }
}

/**
 * Les projets sous `parent`, jusqu'à `depth` niveaux (1 : sous-dossiers directs) ; on ne descend pas dans un projet, ni dans `tmp/` (copies de
 * travail jetables).
 */
export function findProjects(parent: string, depth = 1): string[] {
  const found: string[] = [];
  let entries;
  try {
    entries = readdirSync(parent, { withFileTypes: true });
  } catch {
    return found; // dossier illisible : on le saute, les autres projets tournent
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'tmp') continue;
    const dir = join(parent, e.name);
    if (isProject(dir)) found.push(dir);
    else if (depth > 1) found.push(...findProjects(dir, depth - 1));
  }
  return found.sort();
}

/** Ce que le lead peut faire d'une branche gardée : `stale` (la péremption de la branche : la reprise tente d'abord un rebase ; null quand la branche
 * n'est pas périmée).
 * Pas de geste « intégrer » : il lisait un état retiré en 3.0.0. */
export interface BranchGestures {
  stale: string | null;
}

/** Les gestes de chaque branche gardée qui porte des commits non intégrés, lus sans rien écrire : l'âge de la branche (même seuil que `staleRefusal`). */
function branchGestures(root: string, trees: KeptTree[]): { branchGestures?: Record<string, BranchGestures> } {
  const out: Record<string, BranchGestures> = {};
  for (const t of trees.filter((x) => x.unintegrated > 0 && x.created > 0 && Date.now() - x.created > UNDECIDED_BRANCH_HOURS * 3600_000)) {
    out[t.branch] = { stale: staleRefusal(branchStaleness(root, t.branch, t.base)) };
  }
  return Object.keys(out).length ? { branchGestures: out } : {};
}

/** Le prochain lot (en tête quand il l'est) et les lots en tête des tirables, dans l'ordre du tirage (`ready` de nextUp). */
function headFields(lots: Lot[], ready: Lot[], today: Day): Pick<TourRow, 'next' | 'head'> {
  const byId = new Map(lots.map((l) => [l.id, l]));
  const head = ready.flatMap((l) => {
    const h = headOf(l, byId, today);
    return h ? [{ id: l.id, title: l.title, why: h.why, ...(h.since ? { since: h.since } : {}), days: headWait(h, today) }] : [];
  });
  const first = ready[0];
  if (!first) return { next: null, ...(head.length ? { head } : {}) };
  return { next: { id: first.id, title: first.title, ...(head[0]?.id === first.id ? { head: head[0].why } : {}) }, ...(head.length ? { head } : {}) };
}

/**
 * Ce que le plan seul dit d'un projet, sans git : l'avancement, les lots non clos, les lots clos datés (absent sans). Partagé par la ligne du tour et
 * par celle du panneau des lots (`lead tour --json --panneau`, L1164).
 */
export function planFacts(lots: Lot[], today: Day): Pick<TourRow, 'progress' | 'lots' | 'closed'> {
  const counted = lots.filter((l) => l.status !== 'dropped' && l.every === undefined);
  const progress = {
    done: counted.filter((l) => l.status === 'done').length,
    doing: counted.filter((l) => l.status === 'doing').length,
    todo: counted.filter((l) => l.status === 'todo').length,
    added7: counted.filter((l) => l.created !== undefined && diffDays(l.created, today) >= 0 && diffDays(l.created, today) < ADDED_DAYS).length,
  };
  const closed = lots.filter((l) => l.status === 'done' && l.every === undefined && l.finished !== undefined).map((l) => {
    const { qa, visible } = chainFields(l);
    return {
      id: l.id, finished: l.finished!, ...(l.delivered ? { delivered: true as const } : {}),
      ...(l.delivered?.date ? { deliveredOn: l.delivered.date } : {}), ...(qa ? { qa } : {}), ...(visible ? { visible } : {}),
    };
  });
  return { progress, lots: openLots(lots), ...(closed.length ? { closed } : {}) };
}

/**
 * L1337 : ce que le tour calcule. `tour` : tous les champs, pour l'affichage. `tirage` : les seuls que lit un tirage (`cadence suivant`, moteur de
 * lots) — `error`, `enRevue`, `next`, `head`, puis `free` et `prets` (`withFree`) ; les autres restent vides, une telle ligne ne s'affiche pas.
 * L'audit de dérive, l'avis de revue et l'état du dépôt coûtaient 40 s des 57 s de `cadence suivant`, qui n'en lisait rien.
 */
type Portee = 'tour' | 'tirage';

/** L1129 : les lots prêts que `cadence suivant` tirerait, et les ids de ceux qu'il retient parce qu'ils en nomment un autre, encore ouvert. */
function sansPrealable(ready: Lot[], p: PlanDuTirage): { tirables: Lot[]; retenus: string[] } {
  const retenus = new Set(ready.filter((l) => lotPrealable(l, p)).map((l) => l.id));
  return { tirables: ready.filter((l) => !retenus.has(l.id)), retenus: [...retenus] };
}

/** L'état du dépôt que dit la ligne : non commité, non poussé, livraison en cours, tâche locale du lead. */
function repoField(root: string): string[] {
  const s = repoStatus(root);
  return [
    ...(s.dirty || s.untracked ? ['non commité'] : []), ...(s.ahead ? ['non poussé'] : []),
    ...(lockStatus(sharedStateDir(root))?.live ? ['livraison en cours'] : []), ...localRepoNotes(root, new Date()),
  ];
}

/** Les faits de `cadence session start` pour un projet, sous forme de données ; lecture seule. `o.projects` : les projets qu'un titre peut citer (L1129). */
export function tourRow(dir: string, today: Day, idle = TOUR_IDLE, name = basename(dir), o: { portee?: Portee; projects?: string[] } = {}): TourRow {
  const row = empty(name);
  try {
    const root = gitRoot(dir) ?? dir;
    const plan = planLoader(root)();
    const lots = plan.lots();
    // Un lot dont le start attend, ou que sert un cadence run vivant, est en cours, pas « suivant ».
    const known = withStarted(lots, startedElsewhere(root, cadenceHome()));
    const up = nextUp(known, today);
    const { doing, blocked } = up;
    // L1231 (#90) : un lot dont le dernier run attend le lead n'est ni « prochain » ni tirable ; le tour le dit en revue
    const { champ, ready } = horsRevue(root, doing, up.ready);
    Object.assign(row, champ);
    if (o.portee === 'tirage') {
      // Ce que les champs sautés refusent met aussi cette ligne en erreur : clé `docs:` ou `news:` mal écrite, projet hors de git, dépôt que git ne lit plus
      reglagesAudit(plan, root);
      stateDir(root);
      repoStatus(root);
      return Object.assign(row, headFields(lots, ready, today));
    }
    const { tirables, retenus } = sansPrealable(ready, { lots, refs: plan.refs, today, project: name, projects: o.projects ?? [name] });
    const commits = planCommits(plan, root);
    const all = linkCommits(lots, commits, plan.refs);
    const work = workByLot(plan, root, all, doing.map((l) => l.id));

    row.doing = doing.map((l) => {
      const count = work.get(l.id)?.length ?? 0;
      const last = lastActivity(l, all.byLot.get(l.id) ?? []);
      if (!last) return { id: l.id, commits: count, noActivity: true as const };
      const days = diffDays(last, today);
      return days > idle ? { id: l.id, commits: count, silentDays: days } : { id: l.id, commits: count };
    });
    row.drift = [
      ...audit(plan, root, join(root, 'docs/nouveautes'), today, { commits }).map((i) => `${i.warning ? '⚠' : '✗'} ${i.message}`),
      // L1251 : une maquette close dont un élément a perdu son lot de construction (abandonné, retitré, clôture forcée)
      ...maquettesClosesSansLot({ root, plan, env: process.env }).map((l) => `⚠ ${l}`),
    ];
    row.notes = readNext(stateDir(root))?.lines ?? [];
    const stale = [...new Set(staleNotes(row.notes, lots).flatMap((n) => n.stale))];
    if (stale.length) row.staleNotes = stale;
    Object.assign(row, planFacts(lots, today), dueOf(known, today));
    const waiting = [...gateWaiting(lots, blocked), ...apresWaiting(lots, blocked, today)].map((g) => g.lot.id).concat(retenus);
    if (waiting.length) row.waiting = waiting;
    Object.assign(row, headFields(lots, tirables, today));

    row.repo = repoField(root);
    const kept = keptTrees(root);
    if (kept.length) row.worktrees = kept;
    Object.assign(row, branchGestures(root, kept));
    const noTest = noTestGate(root);
    if (noTest) row.noTest = noTest;
    Object.assign(row, docChamp(root, plan.configFile));
    Object.assign(row, slowGateField(root), ciGapsField(root));
    Object.assign(row, unpublishedField(plan, root, today));
    Object.assign(row, reviewAdviceField(plan, root, doing.map((l) => l.id)));
  } catch (e) {
    return { ...empty(row.project), error: (e instanceof Error ? e.message : String(e)).split('\n')[0]! };
  }
  return row;
}

/**
 * Les projets rangés par la clé `priority:` du cadence.yaml du dossier ; les autres après, par ordre alphabétique. Une
 * clé `depth:` invalide se signale de même. Une priorité illisible ou invalide ne vide pas le tableau : l'ordre
 * alphabétique reste, et une première ligne `cadence.yaml` en erreur le dit. Un dossier qui n'a aucun sous-projet mais
 * est lui-même un projet donne la ligne de ce projet seul (la bande l'interroge depuis le dossier de la session).
 */
export function leadTour(parent: string, today: Day, idle = TOUR_IDLE, depth?: number): TourRow[] {
  return leadTourEntries(parent, today, idle, depth).map((e) => e.row);
}

/**
 * Une ligne du tour avec le dossier de son projet (absent d'une ligne d'erreur du cadence.yaml du dossier) : `cadence suivant` lit les dépôts dans
 * l'ordre du tour.
 */
export interface TourEntry {
  dir?: string;
  row: TourRow;
  /**
   * L1231 : les lots prêts aux ressources libres AVANT le retrait des lots en revue (`row.free` les retire) ; `cadence suivant` les rejuge sur le plan
   * relu, pour dire chacun avec sa raison (« en revue depuis HH:MM ») et ne pas garder un lot relu entre le tour et le tirage. Absent sans lot prêt.
   */
  prets?: FreeLot[];
}

/**
 * `leadTour` avec le dossier de chaque projet, dans le même ordre : un seul calcul de l'ordre et des lots tirables aux ressources libres, partagé par
 * le tour et `cadence suivant`. L1337 : `portee: 'tirage'` saute les champs qu'un tirage ne lit pas (`Portee`).
 */
export function leadTourEntries(parent: string, today: Day, idle = TOUR_IDLE, depth?: number, portee: Portee = 'tour'): TourEntry[] {
  const { errors, projects } = tourProjects(parent, depth);
  const problems = errors.map((error): TourEntry => ({ row: { ...empty('cadence.yaml'), error } }));
  const noms = projetsVoisins(parent, projects);
  return [...problems, ...withFree(projects.map((p) => ({ dir: p.dir, row: tourRow(p.dir, today, idle, p.name, { portee, projects: noms }) })), today)];
}

/**
 * L1129 : les noms des projets du tour, et de ceux du dossier du lead (`findLeadDir`) quand le tour part de plus bas : depuis le dossier d'un seul projet,
 * un titre qui cite un lot d'un voisin se lit comme depuis le dossier entier.
 */
export function projetsVoisins(parent: string, projects: { dir: string; name: string }[]): string[] {
  const noms = new Map(projects.map((p) => [resolve(p.dir), p.name]));
  const lead = findLeadDir(parent);
  if (lead !== parent) for (const p of tourProjects(lead).projects) if (!noms.has(resolve(p.dir))) noms.set(resolve(p.dir), p.name);
  return [...noms.values()];
}

/**
 * Les projets du tour, dans son ordre, chacun avec son dossier et son nom, et les erreurs du cadence.yaml du dossier (une par message) : la clé `depth:`
 * (--depth l'emporte ; invalide, un seul niveau) et `priority:` (illisible, l'ordre alphabétique reste). Un dossier sans sous-projet qui est lui-même un
 * projet donne ce projet seul. Un projet imbriqué est nommé par son chemin depuis le dossier : unique, et adressable par `<projet>:<lot>` depuis ce
 * dossier ; la priorité et l'ordre alphabétique lisent le nom du dossier, comme cadence suivant. Partagé par le tour et le panneau des lots (L1164).
 */
export function tourProjects(parent: string, depth?: number): { errors: string[]; projects: { dir: string; name: string }[] } {
  const errors: string[] = [];
  const attempt = <T>(read: () => T, fallback: T): T => {
    try {
      return read();
    } catch (e) {
      const error = (e instanceof Error ? e.message : String(e)).split('\n')[0]!;
      if (!errors.includes(error)) errors.push(error); // un yaml illisible l'est pour les deux clés : une seule ligne
      return fallback;
    }
  };
  const levels = depth ?? attempt(() => readDepth(parent), 1);
  const dirs = findProjects(parent, levels);
  if (dirs.length === 0 && isProject(parent)) return { errors, projects: [{ dir: parent, name: basename(parent) }] };
  const priority = attempt(() => readPriority(parent), [] as string[]);
  const projects = dirs.map((dir) => ({ dir, key: basename(dir), name: relative(parent, dir).split(sep).join('/') }));
  projects.sort((a, b) => priorityRank(a.key, priority) - priorityRank(b.key, priority) || a.key.localeCompare(b.key) || a.name.localeCompare(b.name));
  return { errors, projects: projects.map(({ dir, name }) => ({ dir, name })) };
}

/** Joint à chaque ligne ses lots prêts aux ressources libres, calculés sur tous les projets du tour : ce qu'un projet tient en retire aux autres. */
function withFree(rows: { dir: string; row: TourRow }[], today: Day): TourEntry[] {
  const ok = rows.filter((x) => !x.row.error);
  const free = readyFree(ok.map((x) => x.dir), cadenceHome(), today);
  return rows.map((x) => {
    const prets = x.row.error ? undefined : free.get(x.dir);
    // L1231 : un lot en revue (`TourRow.enRevue`) n'est pas tirable ; L1129 : ni un lot qui en attend un autre (`TourRow.waiting`)
    const retenus = new Set([...(x.row.enRevue ?? []).map((e) => e.id), ...(x.row.waiting ?? [])]);
    const f = prets?.filter((l) => !retenus.has(l.id));
    if (f?.length) x.row.free = f;
    return { dir: x.dir, row: x.row, ...(prets ? { prets } : {}) };
  });
}

/** La ligne « tirables, ressources libres » du tour, ou null quand aucun lot tirable n'est libre. */
function tourFreeLine(rows: TourRow[], pleins: ReadonlyMap<string, DepotPlein>): string | null {
  return freeLine(rows.filter((r) => r.free).map((r) => ({ project: r.project, free: r.free!, plein: pleins.get(r.project) })), TITLE_MAX);
}

/**
 * Un ⚠ par lot en tête des tirables (validé par l'humain, ou son événement `apres:` passé) qui attend depuis plus de
 * HEAD_WAIT_DAYS jour : il est déjà le premier tiré (prochain, ligne « tirables », cadence suivant), la ligne dit qu'il
 * attend et pourquoi. Un lot « à décider » n'est jamais en tête (`headOf`).
 */
function tourHeadLines(rows: TourRow[]): string[] {
  return rows.flatMap((r) => (r.head ?? []).filter((h) => h.days > HEAD_WAIT_DAYS).map((h) =>
    `⚠ ${r.project} · ${h.id} en tête des tirables, attend depuis ${h.days} j (${h.why}) : ${truncate(h.title, TITLE_MAX)}`));
}

/** La ligne « tirables, ressources libres » (quand un lot tirable est libre), les ⚠ des récurrents échus puis ceux des lots en tête qui attendent : lead tour et lead release. `pleins` : les dépôts aux runs au plafond (`depotsPleins`, L1226). */
export function tourFreeLines(rows: TourRow[], pleins: ReadonlyMap<string, DepotPlein>): string[] {
  const free = tourFreeLine(rows, pleins);
  return [...(free ? [free] : []), ...tourDueLines(rows), ...tourHeadLines(rows)];
}

/** Les worktrees de lot conservés du tour : un titre puis une ligne chacun — dépôt, lot, âge, commits non intégrés, chemin ; rien quand il n'y en a pas. */
export function tourWorktreeLines(rows: TourRow[], now = Date.now()): string[] {
  const lines = rows.flatMap((r) => (r.worktrees ?? []).map((t) => keptLine(r.project, t, now)));
  return lines.length ? [KEPT_TITLE, ...lines] : [];
}

/** Une ligne par projet sans `porte.test` : la porte ne jouera pas la suite ; rien quand tous le déclarent. */
export function tourNoTestLines(rows: TourRow[]): string[] {
  return rows.filter((r) => r.noTest).map((r) => `${r.project} · ${noTestText(r.noTest!)}`);
}

/** Une ligne par projet et par commande de test de la CI que la porte ne joue pas ; rien quand la porte couvre la CI. */
export function tourCiLines(rows: TourRow[]): string[] {
  return rows.flatMap((r) => (r.ciGaps ?? []).map((g) => `${r.project} · ${ciParityText(g)}`));
}

/** Une ligne par projet qui a des lots en service non publiés (⚠ quand le plus ancien attend depuis plus de 3 jours) ; rien quand tout est publié. */
export function tourUnpublishedLines(rows: TourRow[]): string[] {
  return rows.filter((r) => r.unpublished).map((r) => `${r.project} · ${unpublishedLine(r.unpublished!)}`);
}

/**
 * Une ligne ⚠ par branche de lot gardée qui porte des commits non intégrés, créée il y a plus de `UNDECIDED_BRANCH_HOURS` h. Ces branches viennent d'avant
 * 3.0.0 : la ligne propose des gestes qui marchent — reprendre ses commits à la main (`git cherry-pick <base>..<branche>`, la péremption
 * dite quand la branche l'est) ou relancer le lot (`cadence run "<demande>" --lot <lot>`), puis la retirer (`git worktree remove`, `git branch -D`).
 * Une date de création absente (0)
 * n'en marque aucune ; un lot que la config git ne nomme pas (`cadence-lot` absent : `lot` est le nom de la branche) n'a que « intégrer ou retirer à la main ».
 */
export function tourStaleBranchLines(rows: TourRow[], now = Date.now()): string[] {
  return rows.flatMap((r) => (r.worktrees ?? [])
    .filter((t) => t.unintegrated > 0 && t.created > 0 && now - t.created > UNDECIDED_BRANCH_HOURS * 3600_000)
    .map((t) => {
      const head = `⚠ ${r.project} · ${t.lot} · branche créée il y a ${ageText(now - t.created)}, toujours non intégrée (${t.unintegrated} commit(s) non intégré(s))`;
      if (!t.lot.includes(':')) return `${head} · lot non identifié (config git sans cadence-lot) : intégrer ou retirer la branche ${t.branch} à la main`;
      const g = r.branchGestures?.[t.branch];
      const lot = t.lot.slice(t.lot.indexOf(':') + 1);
      const pick = `reprendre ses commits : git cherry-pick ${t.base}..${t.branch}${g?.stale ? ` (${g.stale} : conflits à résoudre à la main)` : ''}`;
      return [head, `branche d'une vague d'avant le retrait (L850)`, pick, `ou relancer le lot : cadence run "<demande>" --lot ${lot}`, `puis la retirer : ${removeGesture(t)}`].join(' · ');
    }));
}

/** Retirer une branche de lot gardée et son worktree s'il existe encore : les commandes git. */
const removeGesture = (t: KeptTree): string => `${t.dir && t.dirExists ? `git worktree remove ${t.dir} && ` : ''}git branch -D ${t.branch}`;

const DRIFT_SHOWN = 2;

/** L'activité d'un lot en cours dans le tour : aucune, silencieux depuis n jours, ou rien à dire. */
const doingActivity = (d: TourRow['doing'][number]): string[] =>
  d.noActivity ? ['aucune activité'] : d.silentDays === undefined ? [] : [`silencieux ${d.silentDays}j`];

/** Une ligne par projet : projet · en cours · en revue (L1231, quand un lot l'est) · dérive · notes · prochain lot prêt · dépôt ; `now` date « depuis HH:MM ». */
export function tourLine(r: TourRow, now = new Date()): string {
  if (r.error) return `${r.project} · ✗ erreur : ${r.error}`;
  const doing = r.doing.length
    ? r.doing.map((d) => `${d.id} (${[commitCount(d.commits), ...doingActivity(d)].join(', ')})`).join(', ')
    : 'rien';
  const drift = r.drift.length
    ? `${r.drift.length} (${r.drift.slice(0, DRIFT_SHOWN).join(' ; ')}${r.drift.length > DRIFT_SHOWN ? ' ; …' : ''})`
    : 'aucune';
  const notes = r.notes.length ? `${truncate(r.notes.join(' / '), NOTES_MAX)}${r.staleNotes ? ` ${staleText(r.staleNotes)}` : ''}` : 'aucune';
  const next = r.next ? `${r.next.id} ${truncate(r.next.title, TITLE_MAX)}${r.next.head ? ` (en tête : ${r.next.head})` : ''}` : 'aucun';
  return [
    r.project, `en cours ${doing}`, ...(r.enRevue?.length ? [`en revue ${r.enRevue.map((e) => enRevueCourt(e, now)).join(', ')}`] : []), `dérive ${drift}`, `notes : ${notes}`, `prochain ${next}`,
    ...(r.waiting?.length ? [`attend ${r.waiting.join(', ')}`] : []), `dépôt ${r.repo.length ? r.repo.join(', ') : 'propre'}`,
  ].join(' · ');
}
