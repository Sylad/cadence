// L1105 : la mesure du lot, « aucun run rendu environnement-perime à la porte sur une semaine », se lit dans cadence inspect. Un run refusé au
// lancement (0 $, aucune session : la vérification du départ a joué) et un run rendu à sa porte après sa session avaient la même cause,
// « environnement périmé » ; on ne pouvait pas dire si le départ voyait ce que la porte voyait.
import { describe, expect, it } from 'vitest';
import { inspectRuns, measureRuns, type PlanLot } from '../src/inspect/inspect.js';
import type { ProjectRun } from '../src/perf/perf-runs.js';

let seq = 0;
const etat = (day: string, over: Partial<ProjectRun>): ProjectRun => ({ id: `r${++seq}`, repo: '/x/alpha', project: 'alpha', lot: `L${seq}`, etat: 'environnement-perime',
  debut: `${day}T10:00:00.000Z`, fin: `${day}T10:30:00.000Z`, ...over });

describe('L1105 : environnement périmé, à la porte ou au lancement', () => {
  it('trois causes distinctes : à la porte ; au lancement (périmé, ou npm ci interrompu)', () => {
    const { losses } = measureRuns([etat('2026-12-15', {}), etat('2026-12-15', { perime_au_lancement: true }),
      etat('2026-12-15', { perime_au_lancement: true, interrompu_au_lancement: true })]);
    expect(losses.map((l) => [l.category, l.cause, l.level])).toEqual([
      ['rendu au lead', 'environnement périmé à la porte', null],
      ['rendu au lead', 'environnement périmé au lancement (aucune session, 0 $)', null],
      ['rendu au lead', 'environnement périmé au lancement (aucune session, 0 $)', null],
    ]);
  });

  it('un refus au lancement la veille n\'est pas la récidive d\'un rendu à la porte ; les deux renvoient au même lot du plan', () => {
    const plan: PlanLot[] = [{ project: 'alpha', id: 'L1105', status: 'todo', title: 'L1105 cadence run : environnement périmé vu au DÉPART, pas à la porte' }];
    const i = inspectRuns([etat('2026-12-14', { perime_au_lancement: true }), etat('2026-12-15', {})], '2026-12-15', plan);
    expect(i.causes.map((c) => [c.cause, c.recidive, c.planLot?.id])).toEqual([['environnement périmé à la porte', false, 'alpha:L1105']]);
    const lancement = inspectRuns([etat('2026-12-16', { perime_au_lancement: true })], '2026-12-16', plan);
    expect(lancement.causes.map((c) => [c.cause, c.planLot?.id])).toEqual([['environnement périmé au lancement (aucune session, 0 $)', 'alpha:L1105']]);
  });
});
