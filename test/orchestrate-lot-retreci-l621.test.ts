import { describe, expect, it } from 'vitest';

import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';

describe('R11 — les refus de --goal restent ceux de L258', () => {
  it('R11 — --goal sans texte : « --goal attend un texte non vide »', () => {
    expect(() => parseOrchestrateArgs(['a:L1', '--goal', '  '])).toThrow('--goal attend un texte non vide');
  });
  it('R11 — --goal suivi d\'une option : « --goal attend un texte, pas l\'option … »', () => {
    expect(() => parseOrchestrateArgs(['a:L1', '--goal', '--dry-run'])).toThrow("--goal attend un texte, pas l'option --dry-run");
  });
});
