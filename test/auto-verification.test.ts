import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const TITRE = 'Auto-verification once the tests are green';

describe('auto-vérification en fin de session (L236)', () => {

  it('R7 — les autres briefs (fix-minors, spec, spec-back, accept, review-small) n\'ont pas le bloc', () => {
    for (const kind of ['fix-minors', 'spec', 'spec-back', 'accept', 'review-small']) {
      expect(read(`../templates/orchestrate/${kind}.md`), kind).not.toContain(TITRE);
    }
  });

  it('R8 — docs/orchestrate-spec.md, le README et le CHANGELOG décrivent l\'auto-vérification (L236)', () => {
    expect(read('../docs/orchestrate-spec.md')).toMatch(/Auto-verification once the tests are green \(L236\)/);
    expect(read('../docs/overview.md')).toContain('L236'); // le détail est parti du README (L326)
    expect(read('../CHANGELOG.md')).toMatch(/auto-verification[^\n]*\(L236[,)]/i);
  });

  it('R9 — le README et le CHANGELOG disent que fix ne relit que ses commits de correction', () => {
    const readme = read('../docs/overview.md').split('\n').find((l) => l.includes('**auto-verification**'))!;
    expect(readme).toContain('of its fix commits, in `fix`');
    const log = read('../CHANGELOG.md').split('\n').find((l) => /^- Auto-verification at the end/.test(l))!;
    expect(log).toContain('of its fix commits, in `fix`');
  });
});
