import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waveReadsIntegrateQueue } from '../src/orchestrate/snapshot.js';
import { RunStore } from '../src/orchestrate/state.js';
import { tempDir } from './helpers.js';

// L532 — `--resume --wave <vague> --integrate <lot>` sur une vague qui tourne encore dépose l'intégration dans sa file (`integrates.log`) au lieu de refuser
// « la vague … tourne encore » ; la vague la prend entre deux étapes, comme un --add (L421) ou une réponse (L407).
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('L532 — intégration déposée sur une vague vivante', () => {

  it("R6 — la file : ajout, relecture, marque « prise » ; absente, elle est vide ; une ligne illisible est ignorée", () => {
    const s = new RunStore(tempDir(), 'w1');
    expect(s.integrateQueue()).toEqual([]);
    const a = s.requestIntegrate('a:L1');
    const b = s.requestIntegrate('b:L2');
    expect(s.integrateQueue().map((e) => [e.id, e.lot])).toEqual([[a, 'a:L1'], [b, 'b:L2']]);
    s.markIntegrateTaken(a);
    expect(s.integrateQueue().map((e) => e.id)).toEqual([b]);
    writeFileSync(join(s.dir, 'integrates.log'), `${readFileSync(join(s.dir, 'integrates.log'), 'utf8')}{pas du json\n`);
    expect(s.integrateQueue().map((e) => e.id)).toEqual([b]);
    expect(s.lots()).toEqual([]);
  });

  it('R7 — sans instantané (vague jouée dans ce processus ou antérieure à L61) : on suppose que la vague lit la file', () => {
    expect(waveReadsIntegrateQueue(tempDir())).toBe(true);
  });
});
