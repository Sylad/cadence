import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('R4 — la page du cycle dit la règle élargie', () => {
  it('R4 — la fausse marque inchange est reconnue par fichier et ligne ou classe, plus « texte reformulé non reconnu »', () => {
    const page = readFileSync(new URL('../docs/orchestrate-cycle.md', import.meta.url), 'utf8');
    expect(page).not.toContain('a reworded text is not recognised');
    expect(page).toContain('same file and line, or same file and class');
  });
});
