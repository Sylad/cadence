import { describe, expect, it, vi } from 'vitest';

import { testWorkers, testWorkersFrom, TEST_WORKERS_ENV } from '../src/porte/workers.js';

describe('L350 R1 — la part de la machine de chaque session', () => {
  it('R1 — CADENCE_TEST_WORKERS = max(1, cœurs ÷ plafond de sessions) : 32 cœurs et plafond 4 donnent 8', () => {
    expect(testWorkers(32, 4)).toBe(8);
    expect(testWorkers(32, 2)).toBe(16);
    expect(testWorkers(10, 4)).toBe(2); // arrondi vers le bas
  });
  it('R1 — jamais moins de 1, même avec plus de sessions que de cœurs ou un plafond absurde', () => {
    expect(testWorkers(2, 4)).toBe(1);
    expect(testWorkers(0, 4)).toBe(1);
    expect(testWorkers(8, 0)).toBe(8);
    expect(testWorkers(Number.NaN, 4)).toBe(1);
  });
  it('R1 — une valeur CADENCE_TEST_WORKERS déjà posée par l\'humain l\'emporte quand c\'est un entier positif ; sinon le calcul', () => {
    expect(testWorkersFrom({ [TEST_WORKERS_ENV]: '3' }, 32, 4)).toBe(3);
    expect(testWorkersFrom({ [TEST_WORKERS_ENV]: '0' }, 32, 4)).toBe(8);
    expect(testWorkersFrom({ [TEST_WORKERS_ENV]: 'beaucoup' }, 32, 4)).toBe(8);
    expect(testWorkersFrom({}, 32, 4)).toBe(8);
  });
});

describe('L350 R7 — la suite de cadence respecte la part de machine', () => {
  const load = async (value: string | undefined) => {
    const saved = process.env[TEST_WORKERS_ENV];
    if (value === undefined) delete process.env[TEST_WORKERS_ENV];
    else process.env[TEST_WORKERS_ENV] = value;
    vi.resetModules();
    try {
      const config = (await import('../vitest.config.js')).default as { test: { maxWorkers?: number; projects: { test: { name: string; maxWorkers?: number } }[] } };
      return { racine: config.test.maxWorkers, principal: config.test.projects.find((p) => p.test.name === 'principal')!.test.maxWorkers };
    } finally {
      if (saved === undefined) delete process.env[TEST_WORKERS_ENV];
      else process.env[TEST_WORKERS_ENV] = saved;
    }
  };
  // L994 (vitest 4) : maxWorkers remplace poolOptions.{forks,threads}.{min,max}* (un seul réglage pour tous les pools, sans minimum qui puisse le contredire)
  it('R7 — vitest.config.ts borne les workers à CADENCE_TEST_WORKERS (la racine et le projet « principal »)', async () => {
    expect(await load('3')).toEqual({ racine: 3, principal: 3 });
  });
  it('R7 — sans la variable, ou avec une valeur invalide, le défaut de vitest reste', async () => {
    for (const v of [undefined, '0', 'abc']) expect(await load(v)).toEqual({ racine: undefined, principal: undefined });
  });
});
