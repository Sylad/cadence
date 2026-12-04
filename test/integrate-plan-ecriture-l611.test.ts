import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indentedSeq } from '../src/plan/plan-ids.js';
import { tempDir } from './helpers.js';

// L611 — la résolution d'un conflit de plan écrit comme Plan.save : lignes longues non repliées, « - » des lots gardés en colonne ou indentés.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('R1 — la taille du plan après résolution', () => {
  it('R1 — indentedSeq : lots en colonne → false, lots indentés → true, commentaires avant le « - » tolérés, aucun « lots: » → true', () => {
    expect(indentedSeq('a: 1\nlots:\n- id: L1\n')).toBe(false);
    expect(indentedSeq('a: 1\nlots:\n# c\n# d\n- id: L1\n')).toBe(false);
    expect(indentedSeq('a: 1\nlots:\n  - id: L1\n')).toBe(true);
    expect(indentedSeq('')).toBe(true);
    expect(indentedSeq('a: 1\n')).toBe(true);
  });
});
