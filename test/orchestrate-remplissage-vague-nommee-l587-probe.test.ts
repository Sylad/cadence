import { describe, expect, it } from 'vitest';

import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';

describe('L587 probe — --no-fill et fillsFreeSlots', () => {

  it('--no-fill répété deux fois : accepté, noFill vrai', () => {
    const a = parseOrchestrateArgs(['a:L1', '--no-fill', '--no-fill']);
    expect(a.noFill).toBe(true);
    expect(a.lots).toHaveLength(1);
  });

  it('sans --no-fill, noFill est faux par défaut', () => {
    expect(parseOrchestrateArgs(['a:L1']).noFill).toBe(false);
    expect(parseOrchestrateArgs(['--continue']).noFill).toBe(false);
  });

  it('--no-fill seul est refusé avec le message du lot', () => {
    expect(() => parseOrchestrateArgs(['--no-fill'])).toThrow("--no-fill s'utilise avec des lots donnés ou avec --continue");
  });

  it('--no-fill avec --resume sans lot ni --continue : le refus ne doit pas casser la reprise d\'une vague', () => {
    // la reprise rejoue la vague telle quelle (doc) : --no-fill y est un no-op inoffensif, pas une erreur de syntaxe
    expect(() => parseOrchestrateArgs(['--resume', '--no-fill'])).not.toThrow();
  });

  it('--no-fill avec --add seul : sans effet, pas refusé par le parseur', () => {
    expect(() => parseOrchestrateArgs(['--add', 'a:L2', '--no-fill'])).not.toThrow();
  });

  it('--no-fill ne devient pas la valeur de --goal / --wave quand il suit un drapeau à valeur optionnelle', () => {
    const a = parseOrchestrateArgs(['--status', '--no-fill', '--continue']);
    expect(a.status).toBe(true);
    expect(a.noFill).toBe(true);
  });

  it('un drapeau inconnu hérité de Object.prototype (--constructor) n\'est pas pris pour un booléen', () => {
    expect(() => parseOrchestrateArgs(['a:L1', 'constructor'])).not.toThrow(/Cannot|not a function/);
    expect(() => parseOrchestrateArgs(['a:L1', '--toString'])).toThrow();
  });
});
