import { describe, expect, it } from 'vitest';

import { readAgents } from '../src/session-claude/launch.js';
import { AGENTS_DIR } from '../src/skills.js';

describe('R5 — la revue 1 balaie les tailles de la fiche', () => {
  it('R5 — agents/ux-reviewer.md (mode maquette) a la ligne « tailles » dans la liste à cocher de la première revue', () => {
    const prompt = readAgents(AGENTS_DIR)['ux-reviewer'].prompt;
    const mockup = prompt.slice(prompt.indexOf('## Mockup mode'), prompt.indexOf('## Conformity mode'));
    expect(mockup).toContain('every size the sheet gives');
  });
});
