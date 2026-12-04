import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readAgents } from '../src/session-claude/launch.js';
import { AGENTS_DIR } from '../src/skills.js';
import { tempDir } from './helpers.js';
const yaml = (y: string) => {
  const dir = tempDir();
  writeFileSync(join(dir, 'cadence.yaml'), y);
  return readPorteConfig(join(dir, 'cadence.yaml'));
};

describe('R3/R4/R10 — le balayage complet dès la première revue', () => {
  it('R3 — agents/ux-reviewer.md (mode maquette) contient la liste à cocher et la consigne nonVerifie', () => {
    const prompt = readAgents(AGENTS_DIR)['ux-reviewer'].prompt;
    const mockup = prompt.slice(prompt.indexOf('## Mockup mode'), prompt.indexOf('## Conformity mode') > 0 ? prompt.indexOf('## Conformity mode') : undefined);
    for (const point of ['checklist', 'nonVerifie', 'every state', 'every rule', 'contrast', 'real envelope', 'gutters', 'empty or stretched panels', 'holes', 'ALL the blocking and major']) expect(mockup, point).toContain(point);
  });
});
