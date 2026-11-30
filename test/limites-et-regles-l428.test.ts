import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('documentation du point « cas limites » (L428, correction)', () => {
  const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
  it('R6 — docs/orchestrate-spec.md, la page de mesure et le CHANGELOG disent qu\'avec une fiche un cas limite qu\'elle ne couvre pas n\'est ni codé ni testé', () => {
    const orch = read('../docs/orchestrate-spec.md');
    const l428 = orch.split('\n').find((l) => l.includes('Limits and rules before the walkthrough (L428)'));
    expect(l428, 'puce L428 de docs/orchestrate-spec.md').toBeDefined();
    expect(l428).toContain('neither coded nor tested');
    expect(l428).toMatch(/except .*the fiche does not cover/);
    const regle = orch.split('\n').find((l) => l.includes('a case the sheet does not cover is written in the report'));
    expect(regle, 'règle « does not invent a rule » de docs/orchestrate-spec.md').toBeDefined();
    expect(regle).toContain('not coded nor tested');
    const mesure = read('../docs/mesures/bug-code-2026-10-29.md');
    expect(mesure).toContain('ni codé ni testé');
    expect(mesure).toMatch(/sauf un cas que la fiche ne couvre pas/);
    const changelog = read('../CHANGELOG.md').split('\n').find((l) => l.includes('Limits and rules, before the walkthrough') && l.includes('L428'));
    expect(changelog, 'entrée L428 du CHANGELOG').toBeDefined();
    expect(changelog).toContain('neither coded nor tested');
  });

  it('R7 — l\'exemple « --follow --reverse » cite L322 (pas L329), qui n\'a pas ce constat', () => {
    const mesure = read('../docs/mesures/bug-code-2026-10-29.md');
    expect(mesure).toMatch(/--reverse`, ce que git ne fait pas \(L322\)/);
    expect(mesure).not.toContain('L329');
  });
  it('R8 — l\'auto-vérification renvoie à la liste des cas limites du bloc L428 au lieu d\'en redonner une seconde', () => {
    const b = read('../templates/orchestrate/implement.md');
    const ligne = b.split('\n').find((l) => l.includes('edge cases (') && l.includes('one test per changed behaviour'));
    expect(ligne, 'ligne de la grille').toBeDefined();
    expect(ligne).toContain('the list of the edge-cases point above');
    expect(ligne).not.toContain('empty, absent, twice, wrong order, refused');
  });
});
