import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readOrchestrateConfig } from '../src/config.js';
import { readAgents } from '../src/orchestrate/launch.js';
import { AGENTS_DIR } from '../src/skills.js';
import { tempDir } from './helpers.js';
const yaml = (y: string) => {
  const dir = tempDir();
  writeFileSync(join(dir, 'cadence.yaml'), y);
  return readOrchestrateConfig(join(dir, 'cadence.yaml'));
};

describe('R1/R2 — orchestrate.maquetteReviews', () => {
  it('R1 — cadence.yaml sans maquetteReviews : le plafond lu est 3', () => {
    expect(readOrchestrateConfig('/nope').maquetteReviews).toBe(3);
    expect(yaml('orchestrate:\n  maquette: true\n').maquetteReviews).toBe(3);
  });
  it('R1 — maquetteReviews: 4 : le plafond lu est 4', () => {
    expect(yaml('orchestrate:\n  maquetteReviews: 4\n').maquetteReviews).toBe(4);
  });
  it('R2 — maquetteReviews: 0 : erreur nommant orchestrate.maquetteReviews', () => {
    expect(() => yaml('orchestrate:\n  maquetteReviews: 0\n')).toThrow('cadence.yaml : orchestrate.maquetteReviews : entier supérieur ou égal à 1 attendu');
    expect(() => yaml('orchestrate:\n  maquetteReviews: -1\n')).toThrow(/orchestrate\.maquetteReviews/);
  });
  it("R2 — maquetteReviews: 2.5 et maquetteReviews: 'trois' : erreur", () => {
    expect(() => yaml('orchestrate:\n  maquetteReviews: 2.5\n')).toThrow(/orchestrate\.maquetteReviews/);
    expect(() => yaml("orchestrate:\n  maquetteReviews: 'trois'\n")).toThrow(/orchestrate\.maquetteReviews/);
    expect(() => yaml('orchestrate:\n  maquetteReviews: true\n')).toThrow(/orchestrate\.maquetteReviews/);
  });
  it("R2 — maquetteReviews n'est plus rejetée comme clé inconnue", () => {
    expect(() => yaml('orchestrate:\n  maquetteReviews: 2\n')).not.toThrow();
  });
});

describe('R3/R4/R10 — le balayage complet dès la première revue', () => {
  it('R3 — agents/ux-reviewer.md (mode maquette) contient la liste à cocher et la consigne nonVerifie', () => {
    const prompt = readAgents(AGENTS_DIR)['ux-reviewer'].prompt;
    const mockup = prompt.slice(prompt.indexOf('## Mockup mode'), prompt.indexOf('## Conformity mode') > 0 ? prompt.indexOf('## Conformity mode') : undefined);
    for (const point of ['checklist', 'nonVerifie', 'every state', 'every rule', 'contrast', 'real envelope', 'gutters', 'empty or stretched panels', 'holes', 'ALL the blocking and major']) expect(mockup, point).toContain(point);
  });
});
