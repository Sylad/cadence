import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';
import { tempDir } from './helpers.js';

const savedHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = savedHome;
});

describe('L498 — file approuvée : orchestrate queue add / show / drop', () => {

  it('R17 — orchestrate queue:L1 : lu comme le lot L1 du projet queue', () => {
    expect(parseOrchestrateArgs(['queue:L1']).lots).toEqual([{ project: 'queue', lot: 'L1', model: undefined }]);
  });
});
