import { describe, expect, it } from 'vitest';


import { readAgents } from '../src/session-claude/launch.js';
import { AGENTS_DIR } from '../src/skills.js';
import { docText } from './docs-text.js';

// L174 (spec etape-spec, S6) : les briefs en aval de la fiche — implement/fix, revue de code (règle → test → vert), conformité UX légère.
const FICHE = 'docs/specs/prochain-match/fiche.yaml';

describe('agents', () => {
  it('code-reviewer décrit la vérification règle → test → vert d\'un lot avec fiche', () => {
    const a = readAgents(AGENTS_DIR)['code-reviewer'];
    expect(a.prompt).toContain('rule → test → green');
    expect(a.prompt).toMatch(/sheet/);
    expect(a.prompt).toMatch(/major/);
  });

  it('ux-reviewer décrit le mode conformité : même maquette, mêmes états, écarts de rendu, pas l\'audit complet, pas raf ux', () => {
    const a = readAgents(AGENTS_DIR)['ux-reviewer'];
    expect(a.prompt).toContain('Conformity mode');
    expect(a.prompt).toContain('not the full audit');
    expect(a.prompt).toMatch(/Conformity mode[\s\S]*`raf ux`/);
  });
});

describe('docs', () => {
  it('le README décrit les briefs aval et la section Hypothèses', () => {
    const readme = docText();
    expect(readme).toContain('règle → test → vert');
    expect(readme).toContain('## Hypothèses');
  });
});
