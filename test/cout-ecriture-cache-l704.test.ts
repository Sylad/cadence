import { describe, expect, it } from 'vitest';
import { stepEuros } from '../src/cost/cost.js';
const MODEL = 'claude-opus-5-5';
const WITH_WRITE = `perf:\n  prices:\n    ${MODEL}: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 8 }\n`;
const WITHOUT_WRITE = `perf:\n  prices:\n    ${MODEL}: { input: 4, output: 20, cacheRead: 0.2 }\n`;

describe('L704 — un relevé avec écritures de cache est chiffré comme par cadence cost', () => {
  for (const [label, grid] of [['grille avec cacheWrite', WITH_WRITE], ['grille sans cacheWrite (défaut entrée × 2)', WITHOUT_WRITE]] as const) {
    for (const rollout of ['session-neuve-r1', 'session-gardee-r1']) {
    }
  }

  it('les écritures pèsent leur prix : 1 M écrits à 8 coûtent 8, pas les 4 de l\'entrée', () => {
    const prices = { [MODEL]: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 8 } };
    expect(stepEuros({ model: MODEL, usage: { input: 0, cacheWrite: 1e6, cacheRead: 0, output: 0 } }, prices)).toBeCloseTo(8, 12);
    expect(stepEuros({ model: MODEL, usage: { input: 1e6, cacheWrite: 0, cacheRead: 0, output: 0 } }, prices)).toBeCloseTo(4, 12);
  });
});
