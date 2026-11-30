import { describe, expect, it } from 'vitest';
import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';
import { waveReadsAdds } from '../src/orchestrate/snapshot.js';
import { RunStore } from '../src/orchestrate/state.js';
import { tempDir } from './helpers.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

describe('L421 — bords de --add', () => {

  it('arguments vides ou mal formés : lot invalide, jamais une demande', () => {
    for (const bad of ['', ':', 'a:', ':L1', 'a:L1@', 'a::L1']) expect(() => parseOrchestrateArgs(['--add', bad]), bad).toThrow();
  });

  it("la file adds.log : id texte, lot numérique, lot absent, modèle non texte, id répété", () => {
    const dir = tempDir();
    const store = RunStore.find(dir, 'x') ?? new RunStore(dir, 'x');
    mkdirSync(store.dir, { recursive: true });
    writeFileSync(
      join(store.dir, 'adds.log'),
      ['{"id":"1","lot":"L1"}', '{"id":2,"lot":7}', '{"id":3}', '{"id":4,"lot":"L4","model":5}', '[]', 'null', '{"id":5,"lot":"L5","project":null}', '{"taken":99}', ''].join('\n'),
    );
    expect(store.addQueue()).toEqual([
      { id: 4, lot: 'L4' },
      { id: 5, lot: 'L5' },
    ]);
  });

  it('requestAdd : les numéros continuent après des demandes prises, un projet vide n\'est pas écrit', () => {
    const dir = tempDir();
    const store = new RunStore(dir, 'x');
    mkdirSync(store.dir, { recursive: true });
    const a = store.requestAdd({ project: '', lot: 'L1' });
    store.markAddTaken(a);
    const b = store.requestAdd({ lot: 'L2' });
    expect(b).toBe(a + 1);
    expect(store.addQueue()).toEqual([{ id: b, lot: 'L2' }]);
    store.markAddTaken(b);
    expect(store.requestAdd({ lot: 'L3' })).toBe(b + 1);
  });

  it('adds.log vide ou ne finissant pas par un saut de ligne : la demande suivante reste lisible', () => {
    const dir = tempDir();
    const store = new RunStore(dir, 'x');
    mkdirSync(store.dir, { recursive: true });
    writeFileSync(join(store.dir, 'adds.log'), '{"id":1,"lot":"L1"}');
    const id = store.requestAdd({ lot: 'L2' });
    expect(id).toBe(2);
    expect(store.addQueue().map((e) => e.lot)).toEqual(['L1', 'L2']);
  });

  it("waveReadsAdds : instantané présent mais state.js absent → la vague est tenue pour ne pas lire la file", () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'tool', 'bin'), { recursive: true });
    writeFileSync(join(dir, 'tool', 'bin', 'cadence.js'), '');
    expect(waveReadsAdds(dir)).toBe(false);
  });
});
