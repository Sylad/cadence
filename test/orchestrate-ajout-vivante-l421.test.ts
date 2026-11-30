import { describe, expect, it } from 'vitest';
import { waveReadsAdds } from '../src/orchestrate/snapshot.js';
import { RunStore } from '../src/orchestrate/state.js';
import { tempDir } from './helpers.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

describe('L421 — ajouter un lot à une vague vivante', () => {

  it('R7 — sans instantané : on suppose que la vague lit la file', () => {
    expect(waveReadsAdds(tempDir())).toBe(true);
  });

  it('R10 — la file : ajout, relecture, marque « prise » ; une ligne illisible est ignorée ; absente elle est vide et n\'est pas prise pour un lot', () => {
    const store = new RunStore(tempDir(), 'w1');
    expect(store.addQueue()).toEqual([]);
    const a = store.requestAdd({ project: 'p', lot: 'L1', model: 'haiku' });
    const b = store.requestAdd({ lot: 'L2' });
    expect(store.addQueue()).toEqual([{ id: a, project: 'p', lot: 'L1', model: 'haiku' }, { id: b, lot: 'L2' }]);
    store.markAddTaken(a);
    expect(store.addQueue().map((e) => e.id)).toEqual([b]);
    expect(store.lots()).toEqual([]);
    writeFileSync(join(store.dir, 'adds.log'), `${readFileSync(join(store.dir, 'adds.log'), 'utf8')}{pas du json\n`);
    expect(store.addQueue().map((e) => e.id)).toEqual([b]);
    expect(store.answerQueue()).toEqual([]); // deux files distinctes
  });
});
