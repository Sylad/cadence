import { describe, expect, it } from 'vitest';

import { LOT_LIKE, parseBudget, parseMaxSessions, parseOrchestrateArgs } from '../src/orchestrate/command-args.js';

import { duration } from '../src/orchestrate/status.js';

describe('L489 — command.ts découpé : chaque règle déplacée se teste dans son module', () => {

  it('parseBudget lit 1500000, 1.5M, 800k et refuse le reste', () => {
    expect(parseBudget('1500000')).toBe(1_500_000);
    expect(parseBudget('1.5M')).toBe(1_500_000);
    expect(parseBudget('800k')).toBe(800_000);
    expect(() => parseBudget('0')).toThrow(/--budget invalide/);
    expect(() => parseBudget('beaucoup')).toThrow(/--budget invalide/);
  });

  it('parseMaxSessions exige un entier ≥ 1 et nomme l’option fautive', () => {
    expect(parseMaxSessions('3')).toBe(3);
    expect(() => parseMaxSessions('0')).toThrow(/--max-sessions invalide/);
    expect(() => parseMaxSessions('2.5', '--interval')).toThrow(/--interval invalide/);
  });

  it('parseOrchestrateArgs sépare projet, lot et modèle, et distingue --budget N de --budget lot=+N', () => {
    const a = parseOrchestrateArgs(['proj:L1@haiku', 'L2', '--budget', '2M', '--budget', 'proj:L1=+200k']);
    expect(a.lots).toEqual([{ project: 'proj', lot: 'L1', model: 'haiku' }, { project: undefined, lot: 'L2', model: undefined }]);
    expect(a.budget).toBe(2_000_000);
    expect(a.lotBudgets).toEqual([{ project: 'proj', lot: 'L1', raise: 200_000, text: '200k' }]);
  });

  it("parseOrchestrateArgs : --goal n'avale pas l'option suivante, une option inconnue est refusée", () => {
    expect(() => parseOrchestrateArgs(['L1', '--goal', '--dry-run'])).toThrow(/--goal attend un texte/);
    expect(() => parseOrchestrateArgs(['--nimporte'])).toThrow(/option inconnue/);
  });

  it('parseOrchestrateArgs : --resume sans valeur prend la vague de --wave, deux vagues différentes sont refusées', () => {
    expect(parseOrchestrateArgs(['--resume', '--wave', '2026-10-04-1412']).resume).toBe('2026-10-04-1412');
    expect(() => parseOrchestrateArgs(['--resume', '2026-10-04-1412', '--wave', '2026-10-05-0900'])).toThrow(/deux vagues/);
  });

  it('LOT_LIKE reconnaît un lot (« : », « / » ou lettres+chiffres) et pas une vague', () => {
    expect(LOT_LIKE.test('proj:L1')).toBe(true);
    expect(LOT_LIKE.test('L489')).toBe(true);
    expect(LOT_LIKE.test('2026-10-04-1412')).toBe(false);
  });

  it('duration écrit les secondes sous la minute, minutes et secondes au-delà', () => {
    expect(duration(42_000)).toBe('42 s');
    expect(duration(125_000)).toBe('2 min 05 s');
  });
});
