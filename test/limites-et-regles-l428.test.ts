import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('documentation du point « cas limites » (L428, correction)', () => {
  const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

  it('R7 — l\'exemple « --follow --reverse » cite L322 (pas L329), qui n\'a pas ce constat', () => {
    const mesure = read('../docs/mesures/bug-code-2026-10-29.md');
    expect(mesure).toMatch(/--reverse`, ce que git ne fait pas \(L322\)/);
    expect(mesure).not.toContain('L329');
  });
});
