import { describe, expect, it } from 'vitest';

import { readAgents } from '../src/session-claude/launch.js';
import { AGENTS_DIR } from '../src/skills.js';

describe('étape spec back : agents', () => {
  it('code-reviewer décrit le mode fiche : lecture seule, quatre vérifications, constats mesurés, pas raf review', () => {
    const a = readAgents(AGENTS_DIR)['code-reviewer'];
    expect(a.prompt).toContain('Sheet mode');
    const mode = a.prompt.slice(a.prompt.indexOf('Sheet mode'));
    expect(mode).toMatch(/sourced or hypothesis/i);
    expect(mode).toMatch(/contradiction/i);
    expect(mode).toMatch(/errors and limits/i);
    expect(mode).toMatch(/one test per rule/i);
    expect(mode).toMatch(/`raf review`/);
  });

});
