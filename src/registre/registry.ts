import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Tokens } from '../session-claude/result.js';
import { escapeRe } from '../plan-ids.js';
import { holderAlive } from '../porte/lock.js';

/**
 * Le registre commun à tous les dossiers de l'utilisateur : les sessions lancées à la main par le lead (`holds/<étiquette>.json`, L255) et
 * les runs de `cadence run` vivants (`runs/<id>.json`, L710). Depuis le retrait des vagues (L853, R4), plus rien ne lit `waves/` ni `slots/`.
 * Les verrous de DÉPÔT restent dans le dépôt (`.git/cadence/orchestrate.lock`).
 */
export function cadenceHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.CADENCE_HOME || join(env.HOME || homedir(), '.cadence', 'orchestrate');
}

/**
 * Les créneaux que le lead peut encore donner à des sous-agents (L853, retrait des vagues R4) : le plafond `total` moins les sessions `outside`
 * (sessions du lead inscrites, `liveHolds`, et runs de `cadence run` vivants, `liveRuns`, L710), jamais négatif.
 * LA formule, dite en mots dans docs/concepts.md (« Slots and holds ») ; test/creneaux-libres-contrat-l598.test.ts la joue avec la bande du lead
 * (`freeSlots` de plugins/cadence-hud/hooks/format.ts) sur le même registre.
 */
export function freeSlots(total: number, outside = 0): number {
  return Math.max(0, total - outside);
}

/**
 * Une session lancée à la main par le lead (sous-agent de correctif, de revue, de QA) : aucune vague ne la porte, le
 * registre ne la voit pas. Le lead l'inscrit (`cadence lead hold`), elle compte dans les créneaux pris jusqu'à son
 * `release` ou, si le lead l'oublie, jusqu'à son échéance, qui la signale ensuite en ⚠ (`expiredHolds`).
 */
interface LeadHold {
  label: string;
  since: string;
  expires: string;
}

const holdsDir = (home: string) => join(home, 'holds');
/** Le libellé est libre (espaces, « / »), le nom de fichier l'encode. */
const holdFile = (home: string, label: string) => join(holdsDir(home), `${encodeURIComponent(label)}.json`);

/** Inscrit la session `label` pour `ttlMinutes` minutes à partir de `now` ; la poser de nouveau la renouvelle. */
export function addHold(home: string, label: string, ttlMinutes: number, now: Date): void {
  mkdirSync(holdsDir(home), { recursive: true });
  const file = holdFile(home, label);
  const hold: LeadHold = { label, since: now.toISOString(), expires: new Date(now.getTime() + ttlMinutes * 60_000).toISOString() };
  writeFileSync(`${file}.tmp`, JSON.stringify(hold));
  renameSync(`${file}.tmp`, file);
}

/** Retire la session `label` ; faux quand elle n'était pas inscrite. */
export function releaseHold(home: string, label: string): boolean {
  const file = holdFile(home, label);
  if (!existsSync(file)) return false;
  rmSync(file, { force: true });
  return true;
}

/** Une session échue reste lisible (et signalée en ⚠) jusqu'à son `release` ou, oubliée, ce délai après son échéance. */
const EXPIRED_HOLD_KEEP_MS = 24 * 3600_000;

/** Lit les sessions du lead : celles dont l'échéance n'est pas passée à `now`, et celles échues depuis moins de 24 h ; le reste, et les fichiers illisibles, sont écartés au passage. */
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
        hold = { label: raw.label, since: String(raw.since), expires: String(raw.expires) };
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
 * Les sessions du lead dont le TTL est échu à `now` (L278) et que personne n'a rendues : plus de créneau pris, mais la
 * session tourne peut-être encore. `lead tour`, `orchestrate --status` et la bande les signalent en ⚠ : le lead la
 * reprend (`lead hold`) ou l'arrête (`lead release`). Rien ne l'arrête ici.
 */
export function expiredHolds(home: string, now: Date): LeadHold[] {
  return scanHolds(home, now).expired;
}

/**
 * Un run de `cadence run` (v2/src/run/run.ts, L710) : une session claude qu'aucune vague ne porte. Le run s'inscrit dans `runs/<id>.json`
 * ({ id, repo, fichier }, `fichier` = son état) le temps de sa session, de sa porte et de son intégration, et s'en retire à la fin ;
 * v2 ne lit pas src/, il écrit lui-même ce format. Il compte quand son état est `en-cours` ET qu'un processus vivant tient son verrou
 * (`<run>.verrou`, pid et heure de démarrage) : le contrôle de l'état « interrompu » de `cadence run --liste` (L709).
 */
interface LiveRun {
  id: string;
  repo: string;
  /** Le lot du plan qu'il sert (`--lot`), écrit dans son état ; absent d'un run sans lot ou lancé par une version d'avant. */
  lot?: string;
}

const runsDir = (home: string) => join(home, 'runs');

/** Le run que l'état `etat` (lu sur disque) décrit, avec son lot quand il en a un. */
const runOf = (raw: { id: unknown; repo: unknown }, etat: { lot?: unknown }): LiveRun =>
  ({ id: String(raw.id), repo: String(raw.repo), ...(typeof etat.lot === 'string' && etat.lot ? { lot: etat.lot } : {}) });

/** Lit une inscription : un porteur vivant tient-il le verrou du run, et le run est-il en cours. Illisible ou absent : aucun porteur vivant connu. */
function readRun(file: string): { alive: boolean; run: LiveRun | null } {
  let alive = false;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const state = String(raw.fichier);
    const lock = JSON.parse(readFileSync(state.replace(/\.json$/, '.verrou'), 'utf8'));
    alive = Number.isInteger(lock.pid) && holderAlive(lock.pid, typeof lock.start === 'string' ? lock.start : undefined);
    const etat = alive ? JSON.parse(readFileSync(state, 'utf8')) : null;
    return { alive, run: etat?.etat === 'en-cours' ? runOf(raw, etat) : null };
  } catch {
    return { alive, run: null };
  }
}

/** Les runs de `cadence run` qui tiennent une session en ce moment ; une inscription dont le verrou n'a plus de porteur vivant (run tué, PC éteint) est écartée au passage. */
export function liveRuns(home: string): LiveRun[] {
  let names: string[];
  try {
    names = readdirSync(runsDir(home)).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const out: LiveRun[] = [];
  for (const n of names.sort()) {
    const file = join(runsDir(home), n);
    const { alive, run } = readRun(file);
    if (run) out.push(run);
    else if (!alive) rmSync(file, { force: true });
  }
  return out;
}

/** Vrai quand `label` cite `word` entier : « run-L710 » cite L710, pas L71 ni L7100. */
const cites = (label: string, word: string) => new RegExp(`(^|[^A-Za-z0-9])${escapeRe(word)}($|[^A-Za-z0-9])`).test(label);

/**
 * Le run vivant que l'étiquette d'un `lead hold` nomme (son id ou son lot), sinon undefined. Un run se compte seul depuis L710 :
 * le tenir aussi par `lead hold` le compterait deux fois (revue L710 : 1 run + hold run-L710 → « 1 sur 3 » au lieu de 2).
 */
export function runNamedBy(label: string, runs: LiveRun[]): LiveRun | undefined {
  return runs.find((r) => cites(label, r.id) || (r.lot !== undefined && cites(label, r.lot)));
}

/** Les sessions qu'aucune vague ne porte et qui prennent un créneau : sessions du lead inscrites et runs vivants de `cadence run` (L710). Le `outside` de `freeSlots`. */
export const outsideSessions = (home: string, now: Date): number => liveHolds(home, now).length + liveRuns(home).length;

/**
 * Ce qu'une session déjà vécue laisse derrière elle quand son lancement suivant (relance de mise en forme, relance après coupure)
 * est abandonné à l'attente d'un créneau : la sortie de cette session, ses jetons, son identifiant (L332).
 */
interface SlotAbandonedAfter {
  /** Session coupée (code 143, sortie vide) dont la relance en session neuve n'a pas eu lieu. */
  relaunched?: { sessionId: string; cause: string; stderr: string };
  /** Session sans `structured_output` dont la relance de mise en forme (`--resume`) n'a pas eu lieu. */
  formatting?: { stdout: string; stderr: string; tokens?: Tokens; sessionId?: string };
}

/** L'attente d'un créneau a été interrompue par `abandon` (L332) : aucun créneau n'a été pris, la session ne part pas. */
export class SlotAbandoned extends Error {
  /** Renseigné par `runSession` quand une session précédente de l'étape a déjà tourné : sa sortie et ses jetons ne se perdent pas. */
  after?: SlotAbandonedAfter;
  constructor(readonly reason: string) {
    super(`attente de créneau abandonnée : ${reason}`);
  }
}
