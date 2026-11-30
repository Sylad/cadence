import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';
import { tempDir } from './helpers.js';

// L657 (issue #44, spec goal-budget-add-resume) : --add reçoit --goal et --budget projet:lot=+N, --resume relit l'objectif changé du plan.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('R3 — un --goal vide ou qui avale l\'option suivante', () => {
  it('R3 — --add p:L --goal --wave w : refus « --goal attend un texte »', () => {
    expect(() => parseOrchestrateArgs(['--add', 'b:L1', '--goal', '--wave', 'w'])).toThrow('--goal attend un texte');
    expect(() => parseOrchestrateArgs(['--add', 'b:L1', '--goal', '  '])).toThrow('--goal attend un texte non vide');
  });
});
