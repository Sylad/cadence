import { describe, expect, it } from 'vitest';
import { stepEuros } from '../src/cost/cost.js';

describe('L704 — orchestrate --dry-run chiffre la part de cache du budget au prix d\'écriture', () => {

  it('un journal qui ne porte que counted est chiffré comme les quatre compteurs qu\'il résume : 90 % écrits, 10 % en sortie', () => {
    const prices = { sonnet: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 6 } };
    const fromCounted = stepEuros({ model: 'sonnet', counted: 1e6 }, prices);
    const fromUsage = stepEuros({ model: 'sonnet', usage: { input: 0, cacheWrite: 9e5, cacheRead: 0, output: 1e5 } }, prices);
    expect(fromCounted).toBeCloseTo(fromUsage as number, 12);
    expect(fromCounted).toBeCloseTo(6.9, 12);
  });
});
