import { describe, expect, it } from 'vitest';

import { waveReadsAnswerQueue } from '../src/orchestrate/snapshot.js';
import { RunStore } from '../src/orchestrate/state.js';
import { tempDir } from './helpers.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

describe('L407 — réponse sur une vague vivante', () => {

  it("R6 — la file : ajout, relecture, marque « prise » ; absente, elle est vide et n'est pas prise pour un lot", () => {
    const store = new RunStore(tempDir(), 'w1');
    expect(store.answerQueue()).toEqual([]);
    const a = store.requestAnswer('a:L1', 'un\ndeux "citation"');
    const b = store.requestAnswer('b:L2', 'trois');
    expect(store.answerQueue().map((e) => [e.lot, e.text])).toEqual([['a:L1', 'un\ndeux "citation"'], ['b:L2', 'trois']]);
    store.markAnswerTaken(a);
    expect(store.answerQueue().map((e) => e.id)).toEqual([b]);
    expect(store.lots()).toEqual([]);
    writeFileSync(join(store.dir, 'answers.log'), `${readFileSync(join(store.dir, 'answers.log'), 'utf8')}{pas du json\n`);
    expect(store.answerQueue().map((e) => e.id)).toEqual([b]); // une ligne illisible est ignorée
  });

  it('R7 — sans instantané (vague jouée dans ce processus ou antérieure à L61) : on suppose que la vague lit la file', () => {
    expect(waveReadsAnswerQueue(tempDir())).toBe(true);
  });
});
