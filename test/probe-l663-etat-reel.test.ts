import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

describe('L663 — le brief exige un test qui appelle l’étape réelle', () => {
  const text = readFileSync(join(root, 'templates/orchestrate/implement.md'), 'utf8');
  it('R1 — implement.md : un lot qui lit un état écrit par une étape du cycle appelle l’étape réelle dans son test', () => {
    expect(text).toMatch(/\[L663\][^\n]*(written by|state)[^\n]*step[^\n]*real step/i);
    expect(text).toMatch(/never (build|forge|hand-write)[^\n]*state/i);
  });
  it('R1 — la ligne L663 de implement.md ne cite pas « maquette » : le brief d’un lot sans écran n’en parle pas', () => {
    const ligne = text.split('\n').find((l) => l.includes('[L663]'))!;
    expect(ligne).not.toMatch(/maquette|mockup/i);
  });
});
