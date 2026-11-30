import { describe, expect, it } from 'vitest';

import { parseMaxSessions } from '../src/orchestrate/command-args.js';

describe('L489 — command.ts découpé : chaque règle déplacée se teste dans son module', () => {

  it('parseMaxSessions exige un entier ≥ 1 et nomme l’option fautive', () => {
    expect(parseMaxSessions('3')).toBe(3);
    expect(() => parseMaxSessions('0')).toThrow(/--max-sessions invalide/);
    expect(() => parseMaxSessions('2.5', '--interval')).toThrow(/--interval invalide/);
  });
});
