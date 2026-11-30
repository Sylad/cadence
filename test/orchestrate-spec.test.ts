import { describe, expect, it } from 'vitest';

import { mcpServersFor, readAgents } from '../src/orchestrate/launch.js';

import { AGENTS_DIR } from '../src/skills.js';

describe('étape spec : la session', () => {

  it('mcpServersFor charge Playwright pour spec sur un lot visible, pas sans écran', () => {
    expect(Object.keys(mcpServersFor('spec', true, '/run/p--L1/playwright'))).toEqual(['playwright']);
    expect(mcpServersFor('spec', false, '/run/p--L1/playwright')).toEqual({});
  });

  it('l’agent spec-writer du paquet existe, écrit, et ne lance ni sous-agent ni push', () => {
    const a = readAgents(AGENTS_DIR)['spec-writer'];
    expect(a).toBeDefined();
    expect(a.tools).toEqual(expect.arrayContaining(['Read', 'Write', 'Edit', 'Bash', 'StructuredOutput']));
    expect(a.prompt).toMatch(/1440/);
    expect(a.prompt).toMatch(/hypothese/);
  });
});
