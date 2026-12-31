// L1363 : le journal des refus que rien d'autre ne note, publication (cadence release), livraison refusée avant d'agir (cadence deliver) et mise en service (scripts/mise-en-service.mjs), lu par
// `cadence inquisition`. Une ligne par refus dans <CADENCE_HOME>/inquisition/refus.jsonl, écrite seulement quand le cadence.yaml le plus proche qui
// déclare `inquisition:` ne la met pas à off. JavaScript : la mise en service tourne sans dist/. N'échoue jamais : un journal perdu ne change pas le refus.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { depotPrincipal } from './runs-du-lot.mjs';

export const journalDesRefus = (home) => join(home, 'inquisition', 'refus.jsonl');

/** La clé la plus proche en remontant depuis `depart` : vraie quand elle est là et pas à off. */
function declaree(depart) {
  for (let dir = resolve(depart); ; dir = dirname(dir)) {
    const f = join(dir, 'cadence.yaml');
    const doc = existsSync(f) ? parse(readFileSync(f, 'utf8')) : null;
    if (doc && typeof doc === 'object' && 'inquisition' in doc) return doc.inquisition !== false && doc.inquisition !== 'off';
    if (dirname(dir) === dir) return false;
  }
}

/** Note un refus ; vrai s'il a été écrit. `type` : « publication », « livraison » ou « mise-en-service ». */
export function noterRefus({ type, depot, version, motif, maintenant = new Date() }, env = process.env) {
  try {
    const principal = depotPrincipal(depot);
    if (!declaree(principal)) return false;
    const f = journalDesRefus(env.CADENCE_HOME || join(env.HOME || homedir(), '.cadence', 'orchestrate'));
    mkdirSync(dirname(f), { recursive: true });
    appendFileSync(f, `${JSON.stringify({ a: maintenant.toISOString(), type, depot: principal, ...(version && { version }), motif: String(motif).split('\n')[0].slice(0, 400) })}\n`);
    return true;
  } catch {
    return false;
  }
}

/** Les refus notés, lignes illisibles passées ; aucun journal : aucun refus. */
export function lireRefus(home) {
  if (!existsSync(journalDesRefus(home))) return [];
  return readFileSync(journalDesRefus(home), 'utf8').split('\n').flatMap((l) => {
    try {
      const r = JSON.parse(l);
      return r && typeof r.a === 'string' && typeof r.type === 'string' && typeof r.depot === 'string' ? [r] : [];
    } catch {
      return [];
    }
  });
}
