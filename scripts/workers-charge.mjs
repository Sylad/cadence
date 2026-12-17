// CADENCE_TEST_WORKERS d'une porte locale (cadence run, cadence verify --gate) d'après la charge de la machine, pas seulement ses cœurs :
// sur 32 cœurs à une charge de 65 à 79 (5 runs), la suite à cœurs ÷ 2 = 16 workers tournait sur une machine déjà 2,5 fois pleine,
// des tests dépassaient leur délai et la porte sortait rouge, verts rejoués seuls.
// JavaScript sans dépendance, comme scripts/verdicts-porte.mjs : src et v2 l'importent hors de leur rootDir.
import { readFileSync } from 'node:fs';
import { availableParallelism, cpus, loadavg } from 'node:os';

/** Plafond de sessions par défaut (CADENCE_MAX_SESSIONS absent ou illisible), le même que src/registre/status.ts. */
const SESSIONS_DEFAUT = 2;
/**
 * Le plancher est cette part de la part pleine : sous une machine saturée, la suite garde un peu de parallélisme (1 worker la ferait durer des heures).
 * C'est aussi le facteur maximal du délai d'une porte (`delaiSelonWorkers`) : à un quart des workers, la suite a jusqu'à quatre fois le temps.
 */
const PART_PLANCHER = 4;

/** Un entier positif écrit (CADENCE_TEST_WORKERS, CADENCE_MAX_SESSIONS), sinon null. */
export const entierPositif = (v) => (/^\d+$/.test(String(v ?? '').trim()) && Number(v) >= 1 ? Number(v) : null);
const nb = (x) => (Math.round(x * 10) / 10).toLocaleString('fr-FR');

/**
 * La part de la machine d'une session : cœurs ÷ plafond de sessions, arrondi vers le bas, jamais moins de 1 (cœurs inconnus ou plafond absurde compris).
 * Le seul calcul de cette part, repris par src/porte/workers.ts (porte déportée) et scripts/rejeu-rouges.mjs (rejeu seul des rouges).
 */
export function partDeLaMachine(coeurs, sessions) {
  const c = Number.isFinite(coeurs) && coeurs > 0 ? coeurs : 0;
  const k = Number.isFinite(sessions) && sessions >= 1 ? sessions : 1;
  return Math.max(1, Math.floor(c / k));
}

/** Le plafond de sessions lu dans l'environnement (CADENCE_MAX_SESSIONS), 2 par défaut. */
export const sessionsDe = (env) => entierPositif(env?.CADENCE_MAX_SESSIONS) ?? SESSIONS_DEFAUT;

/**
 * Les workers de test d'une porte et pourquoi. `env` : CADENCE_TEST_WORKERS (entier positif : le réglage de l'humain l'emporte) et CADENCE_MAX_SESSIONS ;
 * `coeurs` : ceux du run (quota cgroup ou affinité compris) ; `charge` : load average à 1 min, celle de TOUTE la machine ; `coeursMachine` : ceux de la
 * machine, quand ils sont plus que ceux du run (absent ou pas plus : aucun quota, le calcul d'avant).
 * Part pleine = cœurs ÷ plafond de sessions (au moins 1). Cœurs libres = cœurs − charge, arrondi vers le bas ; sous un quota (L1213), la charge se compare
 * aux cœurs de la machine : cœurs libres = min(cœurs du run, cœurs de la machine − charge). Vu le 17-12 sur dark-blue : 6 CPU de quota, 24 cœurs,
 * charge 11,5 comparée aux 6 → « 0 cœur libre », le plancher, sur une machine aux deux tiers libre. Workers = cœurs libres, bornés entre
 * le plancher (part pleine ÷ 4, arrondi vers le haut) et la part pleine. Une charge illisible (négative, non finie) compte comme nulle : la part pleine.
 * `part` est rendue aussi : le délai de la porte en dépend (`delaiSelonWorkers`).
 * @returns {{ workers: number, part: number, raison: string }}
 */
export function workersSelonCharge({ env = {}, coeurs, charge, coeursMachine }) {
  const lus = Number.isFinite(coeurs) && coeurs >= 1;
  const c = lus ? Math.floor(coeurs) : 1;
  // Les cœurs de la machine ne comptent que s'ils dépassent ceux du run (lus) : sinon, aucun quota, la charge se compare aux cœurs du run comme avant
  const m = lus && Number.isFinite(coeursMachine) && Math.floor(coeursMachine) > c ? Math.floor(coeursMachine) : null;
  const sessions = sessionsDe(env);
  const part = partDeLaMachine(c, sessions);
  const pose = entierPositif(env.CADENCE_TEST_WORKERS);
  if (pose) return { workers: pose, part, raison: 'posé dans l\'environnement de l\'appelant (réglage de l\'humain, la charge n\'est pas lue)' };
  const plancher = Math.max(1, Math.ceil(part / PART_PLANCHER));
  const ch = Number.isFinite(charge) && charge > 0 ? charge : 0;
  const libres = m === null ? Math.max(0, Math.floor(c - ch)) : Math.max(0, Math.min(c, Math.floor(m - ch)));
  const lue = m === null ? `charge ${nb(ch)} sur ${c} cœurs` : `charge ${nb(ch)} sur les ${m} cœurs de la machine, ${c} cœurs pour ce run (quota cgroup ou affinité)`;
  if (libres >= part) return { workers: part, part, raison: `${lue} : la part pleine, ${c} cœurs ÷ ${sessions} sessions` };
  if (libres <= plancher) return { workers: plancher, part, raison: `${lue}, ${libres} cœur(s) libre(s) : le plancher, un quart de la part pleine (${part} = ${c} ÷ ${sessions} sessions)` };
  return { workers: libres, part, raison: `${lue} : les ${libres} cœurs libres, sous la part pleine (${part} = ${c} ÷ ${sessions} sessions)` };
}

/**
 * Le délai d'une commande de la porte jouée à `w.workers` workers. `ms` (PORTE_MS, GATE_TIMEOUT_MS : 30 min) vaut pour la part
 * pleine ; à moins de workers, la suite dure plus longtemps : le délai est multiplié par part ÷ workers, entre 1 et 4 (`PART_PLANCHER`). Au plancher, la suite
 * a donc autant de temps-worker qu'à la part pleine. Mesuré (docs/etudes/2026-11-25-temps-lot-prod-et-tests.md) : 1 998 s à 4 workers sous charge 72-76,
 * au-delà des 30 min d'une porte.
 */
export function delaiSelonWorkers(ms, w) {
  const f = w.workers >= 1 && w.part >= 1 ? w.part / w.workers : 1;
  return Math.ceil(ms * Math.min(PART_PLANCHER, Math.max(1, f))); // vers le haut : jamais moins de temps-worker qu'à la part pleine
}

/** Le délai le plus long que `delaiSelonWorkers` puisse rendre pour `ms` : celui d'une porte au plancher (le plafond du timeout d'un Bash de session en dépend). */
export const delaiMaxSelonWorkers = (ms) => ms * PART_PLANCHER;

/**
 * Le quota CPU du cgroup v2 du processus, en cœurs entiers (arrondi vers le bas, 1 au moins), le plus serré de son cgroup et de ses ancêtres ; null sans
 * quota (`max` partout) ou illisible (pas de cgroup v2, autre système). `lire` et `racine` : pour les tests. Un scope systemd `CPUQuota=600%` écrit
 * `600000 100000` dans cpu.max : 6 cœurs.
 */
export function quotaCgroup(lire = (p) => readFileSync(p, 'utf8'), racine = '/sys/fs/cgroup') {
  const chemin = lireOuNull(lire, '/proc/self/cgroup')?.match(/^0::(\/.*)$/m)?.[1]?.trim(); // la ligne du cgroup v2 unifié
  if (!chemin) return null;
  const parties = chemin.split('/').filter(Boolean);
  const quotas = [];
  for (let i = parties.length; i >= 0; i--) quotas.push(coeursDeCpuMax(lireOuNull(lire, [racine, ...parties.slice(0, i), 'cpu.max'].join('/'))));
  const lus = quotas.filter((q) => q !== null);
  return lus.length ? Math.min(...lus) : null;
}

const lireOuNull = (lire, p) => { try { return lire(p); } catch { return null; } }; // la racine n'a pas de cpu.max

/** `600000 100000` → 6 ; `max 100000`, illisible ou nul → null ; un quota fractionnaire arrondi vers le bas, 1 au moins. */
function coeursDeCpuMax(ligne) {
  const m = /^(\d+)\s+(\d+)\s*$/.exec(ligne ?? '');
  const v = m ? Number(m[1]) / Number(m[2]) : 0;
  return Number.isFinite(v) && v > 0 ? Math.max(1, Math.floor(v)) : null;
}

/**
 * Les cœurs lus sur la machine : `coeurs`, ceux du run (`availableParallelism`, affinité, ramenés au quota du cgroup) ; `coeursMachine`, ceux de la
 * machine (`cpus()`), à qui se compare la load average, celle de toute la machine ; `charge`, la load average à 1 min.
 */
export function lireMachine(o = {}) {
  const dispo = o.dispo ?? availableParallelism();
  const quota = o.quota === undefined ? quotaCgroup() : o.quota;
  const tous = o.tous ?? cpus().length;
  const coeurs = quota ? Math.min(dispo, quota) : dispo;
  return { coeurs, coeursMachine: Math.max(coeurs, tous || 0), charge: o.charge ?? loadavg()[0] };
}

/**
 * Les cœurs et la charge d'un appelant qui peut les poser (tests) : `coeurs` posé, rien n'est lu et `coeursMachine` reste celui posé (absent : aucun
 * quota supposé) ; sinon lus sur la machine (`lireMachine`). La charge posée l'emporte toujours.
 */
export function coeursPosesOuLus({ coeurs, charge, coeursMachine } = {}) {
  if (coeurs === undefined) return lireMachine({ charge, tous: coeursMachine });
  return { coeurs, coeursMachine, charge: charge ?? loadavg()[0] };
}

/** La même chose, lue sur la machine (load average à 1 min, cœurs du run et de la machine). */
export function workersDeLaMachine(env, lire = lireMachine()) {
  return workersSelonCharge({ env, coeurs: lire.coeurs, charge: lire.charge, coeursMachine: lire.coeursMachine });
}

/** Facteur maximal d'un délai sous charge : au-delà, un test lent n'est plus un test lent mais un test bloqué. */
const FACTEUR_CHARGE_MAX = 4;

/**
 * Délai d'un test dérivé de la charge de la machine : `ms` (mesuré sur une machine libre) multiplié par charge ÷ cœurs, entre 1 et 4 ; `charge` par défaut la
 * plus haute des load average à 1 et 5 min, lue à l'appel (au chargement de vitest.config.ts ou à la collecte d'un fichier). À 65-79 pour 32 cœurs,
 * des tests dépassaient leur délai de 30 s ou de 120 s dans la porte, verts rejoués seuls.
 */
export function delaiSousCharge(ms, charge = Math.max(loadavg()[0] ?? 0, loadavg()[1] ?? 0), coeurs = availableParallelism()) {
  const facteur = coeurs > 0 && Number.isFinite(charge) ? charge / coeurs : 1;
  return Math.round(ms * Math.min(FACTEUR_CHARGE_MAX, Math.max(1, facteur)));
}

/** La ligne que la porte écrit avant ses commandes : le nombre choisi et pourquoi ; avec `ms`, le délai de chaque commande. */
export const ligneWorkers = (qui, w, ms) =>
  `${qui} : CADENCE_TEST_WORKERS=${w.workers} — ${w.raison}${ms ? ` ; délai de chaque commande ${nb(ms / 60_000)} min` : ''} (L812)`;
