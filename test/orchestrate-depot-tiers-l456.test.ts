import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('L456 C1 — commit sur la branche principale d\'un dépôt tiers', () => {

  it('R10 — la doc d\'orchestrate cite l\'interdiction, wip/<projet>-<lot> et les dépôts non surveillés', () => {
    const doc = readFileSync(new URL('../docs/orchestrate-worktrees.md', import.meta.url), 'utf8');
    const at = doc.indexOf('## A session never commits on another repository');
    expect(at).toBeGreaterThan(-1);
    const section = doc.slice(at, doc.indexOf('\n## ', at + 5));
    expect(section).toContain('wip/<project>-<lot>');
    expect(section.replace(/\s+/g, ' ')).toMatch(/never commits on the main branch/);
    expect(section).toMatch(/direct child/);
    expect(section).toMatch(/other lots of the same wave/);
    expect(section).toMatch(/linked worktree/);
    expect(section).toMatch(/does not undo/);
  });
});
