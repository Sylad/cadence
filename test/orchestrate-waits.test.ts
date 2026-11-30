import { describe, expect, it } from 'vitest';
import { RafError } from '../src/plan.js';

import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';

describe('cadence orchestrate --waits', () => {
  it('s\'analyse avec --since, et refuse un jour invalide', () => {
    expect(parseOrchestrateArgs(['--waits', '--since', '2026-10-12'])).toMatchObject({ waits: true, since: '2026-10-12' });
    expect(() => parseOrchestrateArgs(['--waits', '--since', 'hier'])).toThrow(RafError);
  });
});
