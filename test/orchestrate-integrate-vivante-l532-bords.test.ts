import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.js';
import { RunStore } from '../src/orchestrate/state.js';

// L532 — bords : file vide/absente/doublon, options de reprise, prise d'une demande sans lot, lot déjà repris.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('L532 bords — file', () => {
  it('lot vide « » est accepté par la file puis relu tel quel', () => {
    const s = new RunStore(tempDir(), 'w1');
    const id = s.requestIntegrate('');
    expect(s.integrateQueue()).toEqual([{ id, lot: '' }]);
  });
  it('ligne avec lot non texte ignorée', () => {
    const s = new RunStore(tempDir(), 'w1');
    mkdirSync(s.dir, { recursive: true });
    writeFileSync(join(s.dir, 'integrates.log'), '{"id":1,"lot":42}\n{"id":2}\n[]\nnull\n');
    expect(s.integrateQueue()).toEqual([]);
  });
  it('« prise » d’un numéro inconnu ne casse rien ; prendre deux fois est idempotent', () => {
    const s = new RunStore(tempDir(), 'w1');
    const id = s.requestIntegrate('a:L1');
    s.markIntegrateTaken(99);
    s.markIntegrateTaken(id);
    s.markIntegrateTaken(id);
    expect(s.integrateQueue()).toEqual([]);
    expect(s.requestIntegrate('a:L1')).toBe(id + 1);
  });
  it('la file des intégrations est indépendante de celle des ajouts et des réponses', () => {
    const s = new RunStore(tempDir(), 'w1');
    s.requestIntegrate('a:L1');
    expect(s.requestIntegrate('a:L2')).toBe(2);
    expect(readFileSync(join(s.dir, 'integrates.log'), 'utf8').trim().split('\n')).toHaveLength(2);
  });
});
