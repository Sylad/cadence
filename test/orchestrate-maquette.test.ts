import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readOrchestrateConfig } from '../src/config.js';

import { mcpServersFor, readAgents } from '../src/orchestrate/launch.js';
import { AGENTS_DIR } from '../src/skills.js';
import { tempDir } from './helpers.js';

describe('revue de la maquette : la session', () => {

  it('mcpServersFor charge Playwright pour la maquette, même sur un lot non visible', () => {
    expect(Object.keys(mcpServersFor('maquette', true, '/run/p--L1/playwright'))).toEqual(['playwright']);
    expect(Object.keys(mcpServersFor('maquette', false, '/run/p--L1/playwright'))).toEqual(['playwright']);
  });
});

describe('revue de la maquette : agent et configuration', () => {
  it('l’agent ux-reviewer décrit le mode maquette : captures, cohérence maquette ↔ fiche, lecture seule', () => {
    const a = readAgents(AGENTS_DIR)['ux-reviewer'];
    expect(a.prompt).toMatch(/mockup mode/i);
    for (const attendu of ['maquette.html', 'fiche.yaml', 'data-testid', 'etat', 'message', '1440', '390']) expect(a.prompt, attendu).toContain(attendu);
    expect(a.prompt).toMatch(/not\W+raf ux/i);
  });

  it('orchestrate.maquette : booléen, vrai par défaut, effort.maquette accepté', () => {
    const dir = tempDir();
    const write = (y: string) => {
      writeFileSync(join(dir, 'cadence.yaml'), y);
      return readOrchestrateConfig(join(dir, 'cadence.yaml'));
    };
    expect(readOrchestrateConfig('/nope').maquette).toBe(true);
    expect(readOrchestrateConfig('/nope').effort.maquette).toBe('high');
    expect(write('orchestrate:\n  maquette: false\n  effort:\n    maquette: low\n')).toMatchObject({ maquette: false, effort: { maquette: 'low' } });
    expect(() => write('orchestrate:\n  maquette: oui\n')).toThrow(/maquette/);
  });
});
