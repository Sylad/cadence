import { describe, expect, it } from 'vitest';

import { gateReaches } from '../src/testgate.js';

const GATE = { code: ['src/**/*.ts'], tests: ['test/**'], except: [], threshold: 1 };

describe('bords de la sonde hors porte (L655)', () => {
  it('gateReaches : except vide et motif imbriqué, un test sous src/ n\'est jamais atteint', () => {
    expect(gateReaches(GATE, new Set(['src/a/b.ts']))).toBe(true);
    expect(gateReaches(GATE, new Set(['test/x.ts']))).toBe(false);
    expect(gateReaches({ ...GATE, tests: ['**/*.spec.ts'] }, new Set(['src/a.spec.ts']))).toBe(false);
  });
});
