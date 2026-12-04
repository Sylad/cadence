// L1057 : un run refusé au lancement pour un environnement périmé (aucune session, 0 $) n'a rien implémenté ; rendu à la porte, il a travaillé.
import { describe, expect, it } from 'vitest';
import { runJournals, type ProjectRun } from '../src/perf/perf-runs.js';

const etat = (over: Partial<ProjectRun>): ProjectRun =>
  ({ id: 'r1', repo: '/x/alpha', project: 'alpha', lot: 'L1', etat: 'environnement-perime', debut: '2026-12-04T10:00:00.000Z', fin: '2026-12-04T10:00:01.000Z', ...over });

describe('perf : run environnement-perime refusé au lancement (L1057)', () => {
  it('refusé au lancement : rendu au lead, rien d\'implémenté ; rendu à la porte : implémenté', () => {
    const [lancement] = runJournals([etat({ perime_au_lancement: true, cout_usd: 0 })], () => undefined);
    expect(lancement).toMatchObject({ status: 'handed-back', implemented: false });
    const [porte] = runJournals([etat({ cout_usd: 3.2 })], () => undefined);
    expect(porte).toMatchObject({ status: 'handed-back', implemented: true });
  });
});
