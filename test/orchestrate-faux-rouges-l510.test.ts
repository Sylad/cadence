import { describe, expect, it } from 'vitest';

import { replayRed } from '../src/orchestrate/workers.js';
import { timeoutLimits } from '../src/orchestrate/baseline.js';

const SUITE = ' FAIL  test/a.test.ts > plan-data\nError: Test timed out in 30000ms.\n FAIL  test/b.test.ts > autre\nAssertionError: x\n';

describe('L510 R1 — un test qui expire près de sa limite même seul est un « délai trop juste », pas un bug', () => {
  it('R1 — timeoutLimits lit le délai de chaque test expiré dans la sortie de la suite, et lui seul', () => {
    expect([...timeoutLimits(SUITE)]).toEqual([['test/a.test.ts > plan-data', 30000]]);
    expect(timeoutLimits('').size).toBe(0);
    expect(timeoutLimits('Error: Test timed out in 30000ms.\n').size).toBe(0); // aucun test nommé avant : rien à rattacher
    expect([...timeoutLimits(' ● Suite › lent\n    thrown: "Exceeded timeout of 5000 ms for a test."\n')]).toEqual([['Suite › lent', 5000]]);
  });
  const run = (out: string, code = 0) => async () => ({ code, output: out });
  it('R1 — vert seul à 25 s pour 30 s : instable ET délai trop juste, avec sa durée et sa limite', async () => {
    const r = await replayRed(run(' ✓ test/a.test.ts > plan-data 25012ms\n'), 'vitest {files}', ['test/a.test.ts > plan-data'], SUITE);
    expect(r.red).toEqual([]);
    expect(r.unstable).toEqual(['test/a.test.ts > plan-data']);
    expect(r.tight).toEqual([{ test: 'test/a.test.ts > plan-data', ms: 25012, limit: 30000 }]);
  });
  it('R1 — vert seul à 2 s pour 30 s : instable sous charge, pas de délai trop juste', async () => {
    const r = await replayRed(run(' ✓ test/a.test.ts > plan-data 2.1s\n'), 'vitest {files}', ['test/a.test.ts > plan-data'], SUITE);
    expect(r.unstable).toEqual(['test/a.test.ts > plan-data']);
    expect(r.tight).toEqual([]);
  });
  it('R1 — durée de fichier « (3 tests) 24s » prise faute de ligne du test ; pile à 80 % compte, juste en dessous non', async () => {
    const at = async (line: string) => (await replayRed(run(line), 'v {files}', ['test/a.test.ts > plan-data'], SUITE)).tight.length;
    expect(await at(' ✓ test/a.test.ts (3 tests) 24s\n')).toBe(1);
    expect(await at(' ✓ test/a.test.ts (3 tests) 23999ms\n')).toBe(0);
  });
  it('R1 — durée illisible ou test sans délai dans la suite : pas de délai trop juste', async () => {
    expect((await replayRed(run(' ✓ test/a.test.ts\n'), 'v {files}', ['test/a.test.ts > plan-data'], SUITE)).tight).toEqual([]);
    expect((await replayRed(run(' ✓ test/b.test.ts > autre 29000ms\n'), 'v {files}', ['test/b.test.ts > autre'], SUITE)).tight).toEqual([]);
  });
  it('R1 — un rejeu seul qui reste rouge (expire seul) n\'est jamais un délai trop juste', async () => {
    const r = await replayRed(run(' FAIL  test/a.test.ts > plan-data\nError: Test timed out in 30000ms.\n', 1), 'v {files}', ['test/a.test.ts > plan-data'], SUITE);
    expect(r.red).toEqual(['test/a.test.ts > plan-data']);
    expect(r.tight).toEqual([]);
  });
});
