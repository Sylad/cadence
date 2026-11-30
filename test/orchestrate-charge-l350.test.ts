import { describe, expect, it, vi } from 'vitest';

import { testWorkers, testWorkersFrom, TEST_WORKERS_ENV } from '../src/orchestrate/workers.js';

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
      return ((await import('../vitest.config.js')).default as { test: { poolOptions: { forks?: { minForks?: number; maxForks?: number }; threads?: { minThreads?: number; maxThreads?: number } } } }).test.poolOptions;
    } finally {
      if (saved === undefined) delete process.env[TEST_WORKERS_ENV];
      else process.env[TEST_WORKERS_ENV] = saved;
    }
  };
  it('R7 — vitest.config.ts borne les workers à CADENCE_TEST_WORKERS (forks et threads)', async () => {
    const pool = await load('3');
    expect(pool.forks?.maxForks).toBe(3);
    expect(pool.threads?.maxThreads).toBe(3);
    // vitest refuse de démarrer quand le minimum de son pool dépasse le maximum (« minThreads and maxThreads must not conflict »)
    expect(pool.forks!.minForks!).toBeLessThanOrEqual(3);
    expect(pool.threads!.minThreads!).toBeLessThanOrEqual(3);
  });
  it('R7 — sans la variable, ou avec une valeur invalide, le défaut de vitest reste', async () => {
    expect((await load(undefined)).forks?.maxForks).toBeUndefined();
    expect((await load('0')).forks?.maxForks).toBeUndefined();
    expect((await load('abc')).threads?.maxThreads).toBeUndefined();
  });
});
