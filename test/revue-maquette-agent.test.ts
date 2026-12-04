import { describe, expect, it } from 'vitest';
import { readAgents } from '../src/session-claude/launch.js';
import { AGENTS_DIR } from '../src/skills.js';

describe('revue de la maquette : agent et configuration', () => {
  it('l’agent ux-reviewer décrit le mode maquette : captures, cohérence maquette ↔ fiche, lecture seule', () => {
    const a = readAgents(AGENTS_DIR)['ux-reviewer'];
    expect(a.prompt).toMatch(/mockup mode/i);
    for (const attendu of ['maquette.html', 'fiche.yaml', 'data-testid', 'etat', 'message', '1440', '390']) expect(a.prompt, attendu).toContain(attendu);
    expect(a.prompt).toMatch(/not\W+raf ux/i);
  });

});
