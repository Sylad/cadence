import { describe, expect, it } from 'vitest';
import type { EtatRun } from '../v2/src/run/run.js';
import { measureRuns, runDays } from '../src/inspect/inspect.js';
import { runJournals, type ProjectRun } from '../src/perf/perf-runs.js';
import { passesDesEtats } from '../scripts/passes-sans-commit.mjs';

// Revue L922/t13 : un run rendu pour la connexion perdue (état « connexion », L922/t11) est une fin de run, rendue au lead : le type EtatRun
// la connaît, cadence inspect, la mesure des passes sans commit et perf la comptent, comme un run rendu pour son environnement.
const connexion: EtatRun = 'connexion';
const run = (extra: object = {}): ProjectRun => ({
  id: 'r1', repo: '/d/p', project: 'p', lot: 'L1', etat: connexion, debut: '2026-12-10T08:00:00Z', fin: '2026-12-10T08:00:04Z', cout_usd: 0, ...extra,
}) as ProjectRun;

describe('revue L922/t13 — l\'état « connexion » est une fin de run', () => {
  it('cadence inspect : le jour est retenu, la perte est « rendu au lead » pour la connexion', () => {
    expect(runDays([run()])).toEqual(['2026-12-10']);
    const { lots, losses } = measureRuns([run()]);
    expect(lots.map((l) => l.last)).toEqual(['connexion']);
    expect(losses).toEqual([expect.objectContaining({ category: 'rendu au lead', cause: 'connexion de Claude Code perdue (L922)' })]);
  });

  it('passes-sans-commit compte ses passes comme celles des autres fins ; perf le lit rendu au lead', () => {
    expect(passesDesEtats([run({ corrections: [{ rouge: 'r' }] })]).map((p: { cle: string }) => p.cle)).toEqual(['run:r1/porte-1']);
    expect(runJournals([run()], () => undefined).map((j) => j.status)).toEqual(['handed-back']);
  });
});
