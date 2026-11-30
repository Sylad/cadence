import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';
import { tempDir } from './helpers.js';

// L223 — reprise ciblée d'un lot rendu sur budget : --resume <vague> --budget projet:lot=+N.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('R1 — lecture de --budget projet:lot=+N', () => {
  it('R1 — --budget maritime:B26.4=+200k est lu comme relèvement du lot, --budget 2M comme budget de vague', () => {
    expect(parseOrchestrateArgs(['--resume', '--budget', 'maritime:B26.4=+200k'])).toMatchObject({ lotBudgets: [{ project: 'maritime', lot: 'B26.4', raise: 200_000 }] });
    const wave = parseOrchestrateArgs(['--resume', '--budget', '2M']);
    expect(wave.budget).toBe(2_000_000);
    expect(wave.lotBudgets).toEqual([]);
  });
  it('R1 — deux options --budget projet:lot=+N pour deux lots sont toutes deux prises', () => {
    const a = parseOrchestrateArgs(['--resume', '--budget', 'a:L1=+200k', '--budget', 'a:L2=+0.3M', '--budget', '1M']);
    expect(a.lotBudgets.map((x) => [x.project, x.lot, x.raise])).toEqual([['a', 'L1', 200_000], ['a', 'L2', 300_000]]);
    expect(a.budget).toBe(1_000_000);
  });
});

describe('R8 / R9 / R10 / R13 — refus avant écriture', () => {
  it('R8 — projet:lot=+abc refusé avec le texte exact', () => {
    expect(() => parseOrchestrateArgs(['--resume', '--budget', 'a:L1=+abc'])).toThrow('--budget invalide : a:L1=+abc (projet:lot=+500k)');
  });
  it('R8 — projet:lot=+0 refusé', () => {
    expect(() => parseOrchestrateArgs(['--resume', '--budget', 'a:L1=+0'])).toThrow('--budget invalide : a:L1=+0 (projet:lot=+500k)');
  });
});
