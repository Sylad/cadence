// L956 (D-49) : au tour du lead, une ligne par dépôt qu'une publication ou un banc tient, avec ce qui reste bloqué — les lots tirables du dépôt, qu'aucun
// run neuf ne prendra (cadence suivant et le moteur le sautent) — et ce qui y tourne encore (runs vivants, porte). Vécu 29-11 : 35 min sans run cadence
// pendant la publication 2.0.20, que Sylvain n'a apprises qu'en demandant pourquoi rien ne tournait.
import { resolve } from 'node:path';
import { gitRoot } from '../git.js';
import { liveRuns } from '../registre/registry.js';
import { repoHolders } from '../repo/repo-held.js';
import { tenueDuDepot, tenueTexte } from '../repo/tenue.js';
import type { TourEntry } from './lead.js';

/** Au-delà, les lots tirables bloqués sont comptés (« +2 ») au lieu d'être nommés. */
const LOTS_NOMMES = 3;

const nommer = (ids: string[]): string => `${ids.slice(0, LOTS_NOMMES).join(', ')}${ids.length > LOTS_NOMMES ? ` +${ids.length - LOTS_NOMMES}` : ''}`;

/**
 * « ⏸ cadence tenu par la publication 2.0.21 (depuis 15:19, porte a1b2c3d) · bloqué : aucun run neuf, 3 lots tirables attendent (L958, L959, L961)
 * · en cours : run r1 (L12), cadence verify --gate a1b2c3d » ; rien quand aucun dépôt du tour n'est tenu.
 */
export function tourTenueLines(entries: TourEntry[], env: NodeJS.ProcessEnv, now: Date, home: string): string[] {
  const parDepot = new Map<string, TourEntry[]>();
  for (const e of entries) {
    if (!e.dir || e.row.error) continue;
    const root = resolve(gitRoot(e.dir) ?? e.dir);
    parDepot.set(root, [...(parDepot.get(root) ?? []), e]);
  }
  const runs = parDepot.size ? liveRuns(home) : [];
  return [...parDepot].flatMap(([root, projets]) => {
    const t = tenueDuDepot(root, home, env, now);
    if (!t) return [];
    const libres = projets.flatMap((p) => (p.row.free ?? []).map((l) => l.id));
    const bloque = `aucun run neuf${libres.length ? `, ${libres.length} lot${libres.length > 1 ? 's tirables attendent' : ' tirable attend'} (${nommer(libres)})` : ''}`;
    const enCours = [
      ...runs.filter((r) => resolve(r.repo) === root).map((r) => `run ${r.id}${r.lot ? ` (${r.lot})` : ''}`),
      ...repoHolders(root, false).filter((h) => h.kind !== 'run').map((h) => h.label),
    ];
    return [`⏸ ${projets.map((p) => p.row.project).join(', ')} ${tenueTexte(t)} · bloqué : ${bloque}${enCours.length ? ` · en cours : ${enCours.join(', ')}` : ''}`];
  });
}
