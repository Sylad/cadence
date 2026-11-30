import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readOrchestrateConfig } from '../src/config.js';
import { drawFilter } from '../src/orchestrate/continue.js';
import { tempDir } from './helpers.js';

describe('L390 — réglage de tirage par projet (orchestrate.continue)', () => {

  it('R7 — drawFilter rend null pour un lot tirable, et la cause sinon (exclude avant maxEstimate)', () => {
    const lot = { id: 'L9', title: 't', notes: [], estimate: 5 } as never;
    expect(drawFilter(lot, undefined)).toBeNull();
    expect(drawFilter(lot, { maxEstimate: 5, exclude: [] })).toBeNull();
    expect(drawFilter(lot, { exclude: ['L9'], maxEstimate: 1 })).toMatch(/continue\.exclude/);
  });

  it('R8 — la configuration lit continue.maxEstimate et continue.exclude, et refuse le reste', () => {
    const dir = tempDir();
    const file = join(dir, 'cadence.yaml');
    const read = (y: string) => { writeFileSync(file, y); return readOrchestrateConfig(file); };
    expect(read('orchestrate:\n  test: x\n').continue).toBeUndefined();
    expect(read('orchestrate:\n  continue: { maxEstimate: 0.5, exclude: [L1, " L2 "] }\n').continue).toEqual({ maxEstimate: 0.5, exclude: ['L1', 'L2'] });
    expect(read('orchestrate:\n  continue: { exclude: [L3] }\n').continue).toEqual({ exclude: ['L3'] });
    expect(() => read('orchestrate:\n  continue: { maxEstimate: 0 }\n')).toThrow(/continue\.maxEstimate/);
    expect(() => read('orchestrate:\n  continue: { maxEstimate: gros }\n')).toThrow(/continue\.maxEstimate/);
    expect(() => read('orchestrate:\n  continue: { exclude: L1 }\n')).toThrow(/continue\.exclude/);
    expect(() => read('orchestrate:\n  continue: { exclude: [""] }\n')).toThrow(/continue\.exclude/);
    expect(() => read('orchestrate:\n  continue: { max: 2 }\n')).toThrow(/continue\.max inconnu/);
    expect(() => read('orchestrate:\n  continue: 3\n')).toThrow(/continue doit être un objet/);
  });
});
