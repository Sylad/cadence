import { describe, expect, it } from 'vitest';

import { decisionsOf, ecarteCounts, ecarteLines } from '../src/perf/perf-constats.js';

describe('R2 — taux d’écartés par vague', () => {
  const d = (wave: string, decisions?: any[]) => ({ j: { wave, decisions } });
  it('R2 — deux lots de la même vague s’additionnent ; vagues triées', () => {
    const r = ecarteCounts([d('w2', ['compte']), d('w1', ['ecarte-inchange', 'compte']), d('w1', ['ecarte-inchange'])]);
    expect(r.vagues).toEqual([{ wave: 'w1', constats: 3, ecartes: 2, taux: 2 / 3 }, { wave: 'w2', constats: 1, ecartes: 0, taux: 0 }]);
    expect(r.taux).toBeCloseTo(0.5);
  });
  it('R2 — ensemble vide, décisions vides ou absentes : taux null, pas de NaN', () => {
    expect(ecarteCounts([])).toEqual({ constats: 0, ecartes: 0, taux: null, vagues: [] });
    expect(ecarteCounts([d('w1', []), d('w1')]).taux).toBeNull();
  });
  it('R2 — hors règle n’est pas compté écarté par L622', () => {
    expect(ecarteCounts([d('w1', ['ecarte-hors-regle', 'compte'])])).toMatchObject({ constats: 2, ecartes: 0 });
  });
  it('R2 — un mineur repris écarté (ecarte-deja-note, L649) compte dans le taux, par vague aussi', () => {
    const r = ecarteCounts([d('w1', ['ecarte-deja-note', 'compte']), d('w2', ['ecarte-deja-note', 'ecarte-inchange', 'compte'])]);
    expect(r).toMatchObject({ constats: 5, ecartes: 3 });
    expect(r.vagues).toEqual([{ wave: 'w1', constats: 2, ecartes: 1, taux: 0.5 }, { wave: 'w2', constats: 3, ecartes: 2, taux: 2 / 3 }]);
  });
  it('R2 — decisionsOf : absent, vide, entrée null ou de mauvais type', () => {
    expect(decisionsOf([])).toEqual([]);
    expect(decisionsOf([{}, { constatsRevue: [] }, { constatsRevue: { decision: 'compte' } }, { constatsRevue: [null, 3, 'compte', { decision: 'constructor' }, { decision: 'compte' }] }])).toEqual(['compte']);
  });
  it('R2 — ecarteLines : vide sans constat ; « n/d » sans précédente', () => {
    const p = (v: number) => `${Math.round(v * 100)} %`;
    expect(ecarteLines(ecarteCounts([]), ecarteCounts([]), p)).toEqual([]);
    expect(ecarteLines(ecarteCounts([d('w1', ['compte'])]), ecarteCounts([]), p).join('\n')).toContain('précédente n/d');
  });
});
