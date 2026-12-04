import { describe, expect, it } from 'vitest';

import { percentile } from '../src/perf/percentile.js';

describe('percentile — bornes (L501)', () => {
  it('ne mute pas l’entrée', () => {
    const xs = [3, 1, 2];
    percentile(xs, 0.9);
    expect(xs).toEqual([3, 1, 2]);
  });
  it('p = 1 donne le max ; p minuscule donne le min', () => {
    expect(percentile([5, 1, 9], 1)).toBe(9);
    expect(percentile([5, 1, 9], 0.0001)).toBe(1);
  });
  it('p = 0 : pas d’undefined renvoyé (null ou le min)', () => {
    const r = percentile([5, 1, 9], 0);
    expect(r === null || r === 1).toBe(true);
  });
});
