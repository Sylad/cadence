import { describe, expect, it } from 'vitest';

import { euros, stepEuros, sumEuros, waveEuros } from '../src/cost.js';
import type { PriceGrid } from '../src/perf-config.js';

const GRID: PriceGrid = { sonnet: { input: 3, output: 15, cacheRead: 0.3 }, opus: { input: 15, output: 75, cacheRead: 1.5 } };

describe('L529 bornes — estimation et coût', () => {

  it('modèle absent de la grille : n/d nommé, pas d\'exception ; modèle illisible : « inconnu »', () => {
    expect(stepEuros({ model: 'gpt', counted: 10 }, GRID)).toEqual({ missing: 'gpt' });
    expect(sumEuros([{ model: 'gpt', counted: 10 }], GRID)).toBeNull();
    expect(stepEuros({ model: undefined as never, counted: 10 }, GRID)).toEqual({ missing: 'inconnu' });
    expect(stepEuros({ model: '' as never, counted: 10 }, GRID)).toEqual({ missing: 'inconnu' });
  });

  it('euros : arrondi et signe zéro', () => {
    expect(euros(0)).toBe('0,00');
    expect(euros(1234.5)).toBe('1234,50');
    expect(euros(-0)).toBe('0,00');
  });

  it('waveEuros : liste vide', () => {
    expect(waveEuros([])).toEqual({ total: 0, unknown: 0 });
  });
});
