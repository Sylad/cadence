import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resumeWithoutReplay } from '../src/orchestrate/geste.js';
import { tempDir } from './helpers.js';

// L554 — chaque refus d'orchestrate et chaque lot rendu imprime LE geste suivant exact.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('L554 — un --replay refusé nomme la reprise sans --replay', () => {
  it('R7 — resumeWithoutReplay retire --replay, --wave et --resume mais garde les autres options (--answer à deux valeurs)', () => {
    expect(resumeWithoutReplay('W', ['--resume', '--wave', 'W', '--replay', 'a:L1', '--drop', 'a:L2'])).toBe('cadence orchestrate --resume --wave W --drop a:L2');
    expect(resumeWithoutReplay('W', ['--resume', 'W', '--answer', 'a:L2', 'oui', '--replay', 'a:L1'])).toBe('cadence orchestrate --resume --wave W --answer a:L2 oui');
    expect(resumeWithoutReplay('W', ['--resume', '--wave', 'W', '--replay', 'a:L1'])).toBe('');
  });
});
