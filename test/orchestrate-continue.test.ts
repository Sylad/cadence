import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decisionPending, priorityRank, readPriority } from '../src/orchestrate/continue.js';
import { tempDir } from './helpers.js';

describe('priorité', () => {
  it('lue dans le cadence.yaml du dossier parent (clé priority)', () => {
    const parent = tempDir();
    expect(readPriority(parent)).toEqual([]);
    writeFileSync(join(parent, 'cadence.yaml'), 'priority: [cadence, maritime]\n');
    expect(readPriority(parent)).toEqual(['cadence', 'maritime']);
    writeFileSync(join(parent, 'cadence.yaml'), 'priority: 3\n');
    expect(() => readPriority(parent)).toThrow(/priority/);
  });
  it('le rang : nom exact ou préfixe « nom- » ; les autres après, dans l\'ordre alphabétique', () => {
    const p = ['cadence', 'maritime'];
    expect(priorityRank('cadence', p)).toBe(0);
    expect(priorityRank('maritime-atlas', p)).toBe(1);
    expect(priorityRank('maritimeX', p)).toBe(2);
    expect(priorityRank('ol-companion', p)).toBe(2);
  });
});

describe('lots à décider', () => {
  it('« à décider avec » dans le titre ou une note exclut le lot', () => {
    const lot = (title: string, notes: string[] = []) => ({ title, notes: notes.map((text) => ({ date: '2026-10-01', text })) }) as never;
    expect(decisionPending(lot('X à décider avec Sylvain'))).toBe(true);
    expect(decisionPending(lot('X', ['À décider avec Sylvain avant']))).toBe(true);
    expect(decisionPending(lot('X décidé'))).toBe(false);
  });
  it('« (à décider) » en fin de titre, ou « À décider » sans « avec », exclut aussi le lot (insensible à la casse)', () => {
    const lot = (title: string, notes: string[] = []) => ({ title, notes: notes.map((text) => ({ date: '2026-10-01', text })) }) as never;
    expect(decisionPending(lot('Choisir la base (à décider)'))).toBe(true);
    expect(decisionPending(lot('X', ['À DÉCIDER par Sylvain']))).toBe(true);
    expect(decisionPending(lot('Décider de la base'))).toBe(false);
  });
});
