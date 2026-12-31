// Plan en lecture seule (tenu par un autre outil, décrit par la clé `plan:` de cadence.yaml) et escalade vers Fable de cadence run (L1005).
// Un tel plan ne reçoit pas de `raf review` : ses revues s'y notent avec l'outil du projet (vécu : maritime UXW-4, deux revues non conformes notées par
// scripts/raf.py note, 3e passe jouée par Opus le 02-12). La règle L726 (v2/src/run/escalade.ts) n'y voyait donc aucune revue : pour ce plan, chaque run
// du lot relancé après un run intégré est une passe de correction, et la 3e passe du lot part en Fable sans lire de revue.
// JavaScript sans dépendance de src/, comme scripts/plafond-escalade.mjs : v2 l'importe hors de son rootDir ; src/plan/plan-config.ts y lit FORMAT_KEYS.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Les clés de `plan:` qui décrivent le format d'un autre outil : l'une d'elles rend le plan en lecture seule (src/plan/plan-config.ts). */
export const FORMAT_KEYS = ['lots', 'fields', 'statuses', 'estimates', 'deliveredStatuses', 'integratedStatuses'];

/** Toutes les clés que `plan:` accepte (readPlanConfig, src/plan/plan-config.ts) : une autre est refusée par raf, et dite par scripts/tests-de-lot.mjs. */
export const PLAN_KEYS = ['path', 'project', 'since', 'ignore', 'files', 'lots', 'fields', 'statuses', 'estimates', 'deliveredStatuses', 'integratedStatuses', 'add', 'onWrite', 'commit', 'states', 'transitions', 'doneState', 'deliveredState', 'blockedState', 'extras', 'idPattern', 'requirePlanned', 'journal', 'generated', 'regenerate'];

/** Vrai quand le cadence.yaml de `dossier` décrit un plan tenu par un autre outil ; faux sans fichier, sans clé `plan:` objet, ou s'il ne se lit pas. */
export function planEnLectureSeule(dossier) {
  const f = join(dossier, 'cadence.yaml');
  try {
    const plan = existsSync(f) ? parse(readFileSync(f, 'utf8'))?.plan : undefined;
    return !!plan && typeof plan === 'object' && !Array.isArray(plan) && FORMAT_KEYS.some((k) => plan[k] != null);
  } catch { return false; }
}

/** Les runs intégrés du lot : sur un plan en lecture seule, chacun suivi d'une relance est une passe de plus (le lead relance un lot sur une revue non conforme). */
export const runsIntegres = (runs) => runs.filter((r) => r.etat === 'integre').length;

/** La raison de partir en Fable sur un plan en lecture seule (la passe `passeFable` du lot ou au-delà), ou null. */
export function escaladeLectureSeule(lot, runs, passeFable) {
  const n = runsIntegres(runs);
  return n + 1 >= passeFable ? `${n + 1}e passe du lot ${lot}, plan en lecture seule : ${n} runs intégrés relancés` : null;
}
