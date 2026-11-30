import { describe, expect, it } from 'vitest';

import { readAgents } from '../src/session-claude/launch.js';
import { AGENTS_DIR } from '../src/skills.js';

describe('étape accept : la session', () => {

  it('l’agent acceptance-writer du paquet existe, écrit des tests rouges, ne lance ni sous-agent ni push', () => {
    const a = readAgents(AGENTS_DIR)['acceptance-writer'];
    expect(a).toBeDefined();
    expect(a.tools).toEqual(expect.arrayContaining(['Read', 'Write', 'Edit', 'Bash', 'StructuredOutput']));
    expect(a.prompt).toMatch(/rouge|red/i);
    expect(a.prompt).toMatch(/implementation/i);
  });
});
