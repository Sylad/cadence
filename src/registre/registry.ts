import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import type { Tokens } from '../session-claude/result.js';
import { escapeRe } from '../plan/plan-ids.js';
import { holderAlive } from '../porte/lock.js';
import { champLots, lotsDuRun } from '../../scripts/fournee-run.mjs';
import { depotPrincipal } from '../../scripts/runs-du-lot.mjs';

/**
 * Le registre commun à tous les dossiers de l'utilisateur : les sessions lancées à la main par le lead (`holds/<étiquette>.json`) et
 * les runs de `cadence run` vivants (`runs/<id>.json`). Les anciens `waves/` et `slots/` ne sont plus lus.
 * Les verrous de DÉPÔT restent dans le dépôt (`.git/cadence/`, REPO_LOCK de porte/lock.ts). Le dossier par défaut garde son nom d'avant 3.0.0 :
 * la bande cadence-hud le lit aussi (docs/config.md).
 */
export function cadenceHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.CADENCE_HOME || join(env.HOME || homedir(), '.cadence', 'orchestrate');
}

/**
 * Les créneaux que le lead peut encore donner à des sous-agents : le plafond `total` moins les sessions `outside`
 * (sessions du lead inscrites, `liveHolds`, et runs de `cadence run` vivants, `liveRuns`), jamais négatif.
 * LA formule, dite en mots dans docs/concepts.md (« Slots and holds ») ; test/creneaux-libres-contrat-l598.test.ts la joue avec la bande du lead
 * (`freeSlots` de plugins/cadence-hud/hooks/format.ts) sur le même registre.
 */
export function freeSlots(total: number, outside = 0): number {
  return Math.max(0, total - outside);
}

/**
 * Une session lancée à la main par le lead (sous-agent de correctif, de revue, de QA) : aucun run ne la porte, le
 * registre ne la voit pas. Le lead l'inscrit (`cadence lead hold`), elle compte dans les créneaux pris jusqu'à son
 * `release` ou, si le lead l'oublie, jusqu'à son échéance, qui la signale ensuite en ⚠ (`expiredHolds`).
 */
interface LeadHold {
  label: string;
  since: string;
  expires: string;
  /** Le dépôt de la session (`--projet`, L1204 r1) : gardé au renouvellement et proposé à la reprise d'une session échue. */
  repo?: string;
}

const holdsDir = (home: string) => join(home, 'holds');
/** Le libellé est libre (espaces, « / »), le nom de fichier l'encode. */
const holdFile = (home: string, label: string) => join(holdsDir(home), `${encodeURIComponent(label)}.json`);

/** Inscrit la session `label` pour `ttlMinutes` minutes à partir de `now` (du dépôt `repo` s'il est connu) ; la poser de nouveau la renouvelle. */
export function addHold(home: string, label: string, ttlMinutes: number, now: Date, repo?: string): void {
  mkdirSync(holdsDir(home), { recursive: true });
  const file = holdFile(home, label);
  const hold: LeadHold = { label, since: now.toISOString(), expires: new Date(now.getTime() + ttlMinutes * 60_000).toISOString(), ...(repo ? { repo } : {}) };
  writeFileSync(`${file}.tmp`, JSON.stringify(hold));
  renameSync(`${file}.tmp`, file);
}

/** Le dépôt d'une inscription lue sur disque, quand elle en porte un. */
const repoOf = (raw: { repo?: unknown }): { repo?: string } => (typeof raw.repo === 'string' && raw.repo ? { repo: raw.repo } : {});

/** Une session échue reste lisible (et signalée en ⚠) jusqu'à son `release` ou, oubliée, ce délai après son échéance. */
const EXPIRED_HOLD_KEEP_MS = 24 * 3600_000;

/**
 * Le dépôt inscrit avec la session `label` (L1204 r1), sinon undefined : un renouvellement sans `--projet` le garde. Pas celui d'une session
 * échue depuis 24 h ou plus, que `scanHolds` écarte : une étiquette reprise des jours après est une autre session.
 */
export function heldRepo(home: string, label: string, now: Date): string | undefined {
  try {
    const raw = JSON.parse(readFileSync(holdFile(home, label), 'utf8'));
    const end = Date.parse(raw.expires);
    if (!Number.isFinite(end) || now.getTime() - end >= EXPIRED_HOLD_KEEP_MS) return undefined;
    return repoOf(raw).repo;
  } catch {
    return undefined;
  }
}

/** Retire la session `label` ; faux quand elle n'était pas inscrite. */
export function releaseHold(home: string, label: string): boolean {
  const file = holdFile(home, label);
  if (!existsSync(file)) return false;
  rmSync(file, { force: true });
  return true;
}

/**
 * Lit les sessions du lead : celles dont l'échéance n'est pas passée à `now`, et celles échues depuis moins de 24 h ;
 * le reste, et les fichiers illisibles, sont écartés au passage.
 */
function scanHolds(home: string, now: Date): { live: LeadHold[]; expired: LeadHold[] } {
  let names: string[];
  try {
    names = readdirSync(holdsDir(home)).filter((n) => n.endsWith('.json'));
  } catch {
    return { live: [], expired: [] };
  }
  const live: LeadHold[] = [];
  const expired: LeadHold[] = [];
  for (const n of names) {
    const file = join(holdsDir(home), n);
    let hold: LeadHold | null = null;
    let overdue = false;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      const end = Date.parse(raw.expires);
      if (typeof raw.label === 'string' && Number.isFinite(end)) {
        hold = { label: raw.label, since: String(raw.since), expires: String(raw.expires), ...repoOf(raw) };
        overdue = end <= now.getTime();
        if (now.getTime() - end >= EXPIRED_HOLD_KEEP_MS) hold = null;
      }
    } catch {
      // illisible : écarté
    }
    if (!hold) rmSync(file, { force: true });
    else (overdue ? expired : live).push(hold);
  }
  const byAge = (a: LeadHold, b: LeadHold) => a.since.localeCompare(b.since) || a.label.localeCompare(b.label);
  return { live: live.sort(byAge), expired: expired.sort(byAge) };
}

/** Les sessions du lead dont l'échéance n'est pas passée à `now` : seules elles comptent dans les créneaux. */
export function liveHolds(home: string, now: Date): LeadHold[] {
  return scanHolds(home, now).live;
}

/**
 * Les sessions du lead dont le TTL est échu à `now` et que personne n'a rendues : plus de créneau pris, mais la
 * session tourne peut-être encore. `lead tour` et la bande les signalent en ⚠ : le lead la
 * reprend (`lead hold`) ou l'arrête (`lead release`). Rien ne l'arrête ici.
 */
export function expiredHolds(home: string, now: Date): LeadHold[] {
  return scanHolds(home, now).expired;
}

/**
 * Un run de `cadence run` (v2/src/run/run.ts) : une session claude. Le run s'inscrit dans `runs/<id>.json`
 * ({ id, repo, fichier }, `fichier` = son état) le temps de sa session, de sa porte et de son intégration, et s'en retire à la fin ;
 * v2 ne lit pas src/, il écrit lui-même ce format. Il compte quand son état est `en-cours` ET qu'un processus vivant tient son verrou
 * (`<run>.verrou`, pid et heure de démarrage) : le contrôle de l'état « interrompu » de `cadence run --liste`.
 */
interface LiveRun {
  id: string;
  repo: string;
  /** Le lot du plan qu'il sert (`--lot`), écrit dans son état ; absent d'un run sans lot ou lancé par une version d'avant. */
  lot?: string;
  /** L1346 : tous les lots d'une fournée (`--avec`), porteur en premier ; absent d'un run d'un seul lot. Se lit par `lotsDuRun`. */
  lots?: string[];
  /**
   * Son dépôt principal (`depot` de son état, L1140) : `repo` est le dossier d'où il est lancé, un worktree ou un clone `.bb-<projet>-<lot>` ;
   * absent d'un run lancé par une version d'avant.
   */
  depot?: string;
}

const runsDir = (home: string) => join(home, 'runs');

/** Le run que l'état `etat` (lu sur disque) décrit, avec son lot quand il en a un. */
const runOf = (raw: { id: unknown; repo: unknown }, etat: { lot?: unknown; lots?: unknown; depot?: unknown }): LiveRun => ({
  id: String(raw.id), repo: String(raw.repo),
  ...(typeof etat.lot === 'string' && etat.lot ? { lot: etat.lot } : {}), ...champLots(etat), ...(typeof etat.depot === 'string' && etat.depot ? { depot: etat.depot } : {}),
});

/**
 * Lit une inscription : un porteur vivant tient-il le verrou du run, et le run est-il en cours. Illisible ou absent : aucun porteur vivant connu.
 * L1250 : `quota`, l'heure de remise à zéro (`quota.reprise` de son état, une date ISO) d'un run en état `quota` dont le porteur vivant attend.
 */
function readRun(file: string): { alive: boolean; run: LiveRun | null; quota?: QuotaRun } {
  let alive = false;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const state = String(raw.fichier);
    const lock = JSON.parse(readFileSync(state.replace(/\.json$/, '.verrou'), 'utf8'));
    alive = Number.isInteger(lock.pid) && holderAlive(lock.pid, typeof lock.start === 'string' ? lock.start : undefined);
    const etat = alive ? JSON.parse(readFileSync(state, 'utf8')) : null;
    const reprise: unknown = etat?.etat === 'quota' ? etat.quota?.reprise : undefined;
    // l'instant, en ISO UTC : cadence run écrit toISOString() ; un état écrit autrement (décalage, date seule) est lu comme lui (Date.parse)
    const quand = typeof reprise === 'string' ? Date.parse(reprise) : Number.NaN;
    const attend = Number.isNaN(quand) ? {} : { quota: { ...runOf(raw, etat), reprise: new Date(quand).toISOString() } };
    return { alive, run: etat?.etat === 'en-cours' ? runOf(raw, etat) : null, ...attend };
  } catch {
    return { alive, run: null };
  }
}

/** L1250 (issue #95) : un run qui attend la remise à zéro du quota ; `reprise`, l'heure annoncée (ISO), lue dans son état. */
interface QuotaRun extends LiveRun {
  reprise: string;
}

/**
 * Une lecture du registre : chaque inscription est lue une fois, un run est rendu en session, en attente du quota, ou pas du tout — jamais
 * deux fois (L1250). Une inscription dont le verrou n'a plus de porteur vivant (run tué, PC éteint) est écartée au passage.
 */
export function runsInscrits(home: string): { sessions: LiveRun[]; attentes: QuotaRun[] } {
  const sessions: LiveRun[] = [];
  const attentes: QuotaRun[] = [];
  let names: string[];
  try {
    names = readdirSync(runsDir(home)).filter((n) => n.endsWith('.json'));
  } catch {
    return { sessions, attentes };
  }
  for (const n of names.sort()) {
    const file = join(runsDir(home), n);
    const { alive, run, quota } = readRun(file);
    if (run) sessions.push(run);
    else if (quota) attentes.push(quota);
    else if (!alive) rmSync(file, { force: true });
  }
  return { sessions, attentes };
}

/**
 * L1250 : les runs inscrits en état `quota` qu'un processus vivant attend (l'attente de `cadence run`, v2/src/run/attente-quota.ts : elle
 * garde l'inscription). Ils ne tiennent pas de session (`liveRuns` ne les compte pas : créneaux, gardes, dépôt tenu), mais gardent leur place
 * au moteur de lots, qui ne lance rien avant leur heure. Une attente morte n'est pas rendue (son inscription est écartée).
 */
export const quotaRuns = (home: string): QuotaRun[] => runsInscrits(home).attentes;

/**
 * Les runs de `cadence run` qui tiennent une session en ce moment ; une inscription dont le verrou n'a plus de porteur
 * vivant (run tué, PC éteint) est écartée au passage.
 */
export const liveRuns = (home: string): LiveRun[] => runsInscrits(home).sessions;

/** Vrai quand `label` cite `word` entier : « run-L710 » cite L710, pas L71 ni L7100. */
export const cites = (label: string, word: string) => new RegExp(`(^|[^A-Za-z0-9])${escapeRe(word)}($|[^A-Za-z0-9])`).test(label);

/**
 * Les noms de `names` que l'étiquette cite en mot entier, le plus long d'abord et chaque occurrence prise une fois (L1204) :
 * « revue-canopy-geoserver » cite canopy-geoserver, pas aussi geoserver.
 */
export function citedNames(label: string, names: string[]): Set<string> {
  const out = new Set<string>();
  let rest = label;
  for (const n of [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length)) {
    const masked = rest.replace(new RegExp(`(^|[^A-Za-z0-9])${escapeRe(n)}(?=$|[^A-Za-z0-9])`, 'g'), (_m, p: string) => p + ' '.repeat(n.length));
    if (masked !== rest) out.add(n);
    rest = masked;
  }
  return out;
}

/** Le chemin réel d'un dossier (liens suivis), sinon le chemin tel quel : un run inscrit par un lien et `--projet` par le vrai chemin sont le même dépôt. */
export const realPath = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};

/**
 * Le dépôt d'un run (L1204 r1) : `depot` de son état, sinon le dépôt principal du dossier d'où il est lancé (un worktree compte pour son dépôt),
 * chemin réel. Jamais le seul dossier : un run lancé du clone `.bb-cadence-L1206` est un run de cadence.
 */
export const runRepo = (r: Pick<LiveRun, 'repo' | 'depot'>): string => realPath(r.depot || depotPrincipal(r.repo));

/** L1139 : les runs vivants du dépôt de `root`, ceux lancés d'un de ses worktrees compris ; git n'est interrogé que si un run vit. */
export function runsOf(home: string, root: string): LiveRun[] {
  const runs = liveRuns(home), depot = runs.length ? realPath(depotPrincipal(root)) : '';
  return runs.filter((r) => runRepo(r) === depot);
}

/**
 * Les dossiers d'où tourne un run (L1216) : son worktree ou son clone, tel qu'inscrit et chemin réel. Une étiquette qui cite le worktree
 * `mapui-dev` d'un run de mapui nomme ce run : sinon le hold passe et le run compte deux fois.
 */
const runDirs = (r: LiveRun): string[] => [...new Set([resolve(r.repo), realPath(r.repo)])];

/** Le dépôt dont relève la session d'un `lead hold` (L1204). */
interface HoldScope {
  /** La racine du dépôt de `--projet` : seul un run de ce dépôt est nommé par son lot. */
  repo?: string;
  /** Les projets du dossier du lead (chemin relatif et dernier segment) : ceux que l'étiquette cite disent son dépôt. */
  projects?: string[];
}

/** Vrai quand le dépôt `repo` porte le nom `name` (son dernier segment, ou ses derniers segments pour « groupe/projet »). */
const repoIs = (repo: string, name: string): boolean => {
  const path = repo.split(sep).join('/');
  return path === name || path.endsWith(`/${name}`);
};

/**
 * Les dépôts que l'étiquette nomme (L1204) : projets du dossier du lead, dépôts des runs vivants et dossiers d'où ils tournent (L1216), hors noms qui sont aussi l'id ou le lot
 * d'un run cité — « revue-L304 » ne nomme pas un projet qui s'appellerait L304, il nomme le lot.
 */
export function reposNamed(label: string, runs: LiveRun[], projects: string[]): Set<string> {
  const ids = new Set(runs.flatMap((r) => [r.id, ...lotsDuRun(r)]));
  const names = runs.flatMap((r) => [runRepo(r), ...runDirs(r)].map((p) => basename(p)));
  return citedNames(label, [...projects, ...names].filter((n) => !ids.has(n)));
}

/**
 * Le run vivant que l'étiquette d'un `lead hold` nomme (son id ou son lot), sinon undefined. Un run se compte seul :
 * le tenir aussi par `lead hold` le compterait deux fois (1 run + un hold qui le nomme → « 1 sur 3 » au lieu de 2).
 * L'id d'un run est unique sur la machine : toujours comparé. Un id de lot ne l'est que dans son dépôt (L1204, issue #83 : L304 de
 * canopy-geoserver bloquait revue-L304-mapui) : il n'est comparé qu'aux runs du dépôt de la session — `scope.repo` (--projet), sinon les
 * dépôts que l'étiquette cite par leur nom, ou par le nom du worktree ou du clone d'où le run tourne (L1216) ; une étiquette qui n'en cite aucun
 * reste comparée à tous (le dépôt n'est pas connu).
 */
export function runNamedBy(label: string, runs: LiveRun[], scope: HoldScope = {}): LiveRun | undefined {
  const byId = runs.find((r) => cites(label, r.id));
  if (byId) return byId;
  const byLot = runs.filter((r) => lotsDuRun(r).some((l) => cites(label, l)));
  if (scope.repo !== undefined) {
    const repo = realPath(depotPrincipal(scope.repo));
    return byLot.find((r) => runRepo(r) === repo);
  }
  const named = reposNamed(label, runs, scope.projects ?? []);
  if (named.size === 0) return byLot[0];
  const cited = (paths: string[]) => [...named].some((n) => paths.some((p) => repoIs(p, n)));
  // le dépôt nommé d'abord, puis le dossier d'où tourne un run vivant (L1216), ramené à son dépôt (L1219) : un dépôt mapui-dev qui sert L304
  // passe avant un worktree mapui-dev de mapui ; ce worktree, qu'il serve L304 ou un autre lot (L305), désigne le L304 de mapui — son nom
  // masque « mapui » dans l'étiquette, le run lancé de mapui ne serait plus reconnu et compterait deux fois
  const viaDirs = new Set(runs.filter((r) => cited(runDirs(r))).map(runRepo));
  return byLot.find((r) => cited([runRepo(r)])) ?? byLot.find((r) => viaDirs.has(runRepo(r)));
}

/** Les sessions qui prennent un créneau : sessions du lead inscrites et runs vivants de `cadence run`. Le `outside` de `freeSlots`. */
export const outsideSessions = (home: string, now: Date): number => liveHolds(home, now).length + liveRuns(home).length;

/**
 * Ce qu'une session déjà vécue laisse derrière elle quand son lancement suivant (relance de mise en forme, relance après coupure)
 * est abandonné à l'attente d'un créneau : la sortie de cette session, ses jetons, son identifiant.
 */
interface SlotAbandonedAfter {
  /** Session coupée (code 143, sortie vide) dont la relance en session neuve n'a pas eu lieu. */
  relaunched?: { sessionId: string; cause: string; stderr: string };
  /** Session sans `structured_output` dont la relance de mise en forme (`--resume`) n'a pas eu lieu. */
  formatting?: { stdout: string; stderr: string; tokens?: Tokens; sessionId?: string };
}

/** L'attente d'un créneau a été interrompue par `abandon` : aucun créneau n'a été pris, la session ne part pas. */
export class SlotAbandoned extends Error {
  /** Renseigné par `runSession` quand une session précédente de l'étape a déjà tourné : sa sortie et ses jetons ne se perdent pas. */
  after?: SlotAbandonedAfter;
  constructor(readonly reason: string) {
    super(`attente de créneau abandonnée : ${reason}`);
  }
}
