import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

describe('la sonde ne joue pas sur un diff que la porte n\'atteint pas (L655, issue #49)', () => {

  it('R5 — le brief et la documentation de l\'étape disent la condition', () => {
    expect(readFileSync(join(root, 'docs/orchestrate-gate.md'), 'utf8')).toContain('does not reach');
    expect(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')).toContain('L655');
  });
});
