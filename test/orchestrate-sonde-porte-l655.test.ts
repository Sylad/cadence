import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { gateReaches } from '../src/testgate.js';

const root = join(import.meta.dirname, '..');
const GATE = { code: ['*.ts', '!*.spec.ts'], tests: ['*.spec.ts'], except: ['types.ts'], threshold: 1 };

describe('la sonde ne joue pas sur un diff que la porte n\'atteint pas (L655, issue #49)', () => {
  it('R1 — gateReaches : un fichier de code hors exception, jamais un test ni une exception, ni rien', () => {
    expect(gateReaches(GATE, new Set(['a.ts']))).toBe(true);
    expect(gateReaches(GATE, new Set())).toBe(false);
    expect(gateReaches(GATE, new Set(['style.css', 'run.sh']))).toBe(false);
    expect(gateReaches(GATE, new Set(['types.ts']))).toBe(false);
    expect(gateReaches(GATE, new Set(['a.spec.ts']))).toBe(false);
    expect(gateReaches(GATE, new Set(['style.css', 'b.ts']))).toBe(true);
  });

  it('R5 — le brief et la documentation de l\'étape disent la condition', () => {
    expect(readFileSync(join(root, 'docs/orchestrate-gate.md'), 'utf8')).toContain('does not reach');
    expect(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')).toContain('L655');
  });
});
