// L812 : CADENCE_TEST_WORKERS d'une porte locale (cadence run, cadence verify --gate) d'après la charge de la machine, pas seulement ses cœurs.
// Vécu : le 23-11, run L808 rendu 2 fois porte rouge, Big-Blue (32 cœurs) à une charge de 65 à 79 avec 5 runs ; la suite à cœurs ÷ 2 = 16 workers
// sur une machine déjà 2,5 fois pleine : des tests dépassaient leur délai, verts rejoués seuls (97/97).
// JavaScript sans dépendance, comme scripts/verdicts-porte.mjs : src et v2 l'importent hors de leur rootDir.
import { availableParallelism, loadavg } from 'node:os';

/** Plafond de sessions par défaut (CADENCE_MAX_SESSIONS absent ou illisible), le même que src/registre/status.ts. */
const SESSIONS_DEFAUT = 2;
/** Le plancher est cette part de la part pleine : sous une machine saturée, la suite garde un peu de parallélisme (1 worker la ferait durer des heures). */
const PART_PLANCHER = 4;

const entierPositif = (v) => (/^\d+$/.test(String(v ?? '').trim()) && Number(v) >= 1 ? Number(v) : null);
const nb = (x) => (Math.round(x * 10) / 10).toLocaleString('fr-FR');

/**
 * Les workers de test d'une porte et pourquoi. `env` : CADENCE_TEST_WORKERS (entier positif : le réglage de l'humain l'emporte) et CADENCE_MAX_SESSIONS ;
 * `coeurs` ; `charge` : load average à 1 min.
 * Part pleine = cœurs ÷ plafond de sessions (L350, au moins 1). Cœurs libres = cœurs − charge, arrondi vers le bas. Workers = cœurs libres, bornés entre
 * le plancher (part pleine ÷ 4, arrondi vers le haut) et la part pleine. Une charge illisible (négative, non finie) compte comme nulle : la part pleine.
 * @returns {{ workers: number, raison: string }}
 */
export function workersSelonCharge({ env = {}, coeurs, charge }) {
  const pose = entierPositif(env.CADENCE_TEST_WORKERS);
  if (pose) return { workers: pose, raison: 'posé dans l\'environnement de l\'appelant (réglage de l\'humain, la charge n\'est pas lue)' };
  const c = Number.isFinite(coeurs) && coeurs >= 1 ? Math.floor(coeurs) : 1;
  const sessions = entierPositif(env.CADENCE_MAX_SESSIONS) ?? SESSIONS_DEFAUT;
  const part = Math.max(1, Math.floor(c / sessions));
  const plancher = Math.max(1, Math.ceil(part / PART_PLANCHER));
  const ch = Number.isFinite(charge) && charge > 0 ? charge : 0;
  const libres = Math.max(0, Math.floor(c - ch));
  const lue = `charge ${nb(ch)} sur ${c} cœurs`;
  if (libres >= part) return { workers: part, raison: `${lue} : la part pleine, ${c} cœurs ÷ ${sessions} sessions` };
  if (libres <= plancher) return { workers: plancher, raison: `${lue}, ${libres} cœur(s) libre(s) : le plancher, un quart de la part pleine (${part} = ${c} ÷ ${sessions} sessions)` };
  return { workers: libres, raison: `${lue} : les ${libres} cœurs libres, sous la part pleine (${part} = ${c} ÷ ${sessions} sessions)` };
}

/** La même chose, lue sur la machine (load average à 1 min, cœurs disponibles). */
export function workersDeLaMachine(env, lire = { coeurs: availableParallelism(), charge: loadavg()[0] }) {
  return workersSelonCharge({ env, coeurs: lire.coeurs, charge: lire.charge });
}

/** Facteur maximal d'un délai sous charge : au-delà, un test lent n'est plus un test lent mais un test bloqué. */
const FACTEUR_CHARGE_MAX = 4;

/**
 * Délai d'un test dérivé de la charge de la machine : `ms` (mesuré sur une machine libre) multiplié par charge ÷ cœurs, entre 1 et 4 ; `charge` par défaut la
 * plus haute des load average à 1 et 5 min, lue à l'appel (au chargement de vitest.config.ts ou à la collecte d'un fichier). Le 23-11, à 65-79 pour 32 cœurs,
 * L563 R13 dépassait 30 s et mise-en-service L330 120 s dans la porte, verts rejoués seuls.
 */
export function delaiSousCharge(ms, charge = Math.max(loadavg()[0] ?? 0, loadavg()[1] ?? 0), coeurs = availableParallelism()) {
  const facteur = coeurs > 0 && Number.isFinite(charge) ? charge / coeurs : 1;
  return Math.round(ms * Math.min(FACTEUR_CHARGE_MAX, Math.max(1, facteur)));
}

/** La ligne que la porte écrit avant ses commandes : le nombre choisi et pourquoi. */
export const ligneWorkers = (qui, w) => `${qui} : CADENCE_TEST_WORKERS=${w.workers} — ${w.raison} (L812)`;
