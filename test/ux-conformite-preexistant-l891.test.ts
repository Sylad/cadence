import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// L891 : la revue UX de conformité sépare les constats du lot (bloquent) des défauts préexistants (lots à part, ne bloquent pas).
const root = join(__dirname, '..');
const plat = (f: string) => readFileSync(join(root, f), 'utf8').replace(/\s+/g, ' ');
const entre = (t: string, a: string, b: string) => t.slice(t.indexOf(a), t.indexOf(b));

const ux = plat('agents/ux-reviewer.md');
const conformite = entre(ux, '## Conformity mode', '## Method');

describe('L891 — revue UX de conformité qui converge', () => {
  it('le mode conformité trie chaque constat : du lot ou préexistant, avec sa preuve à la base du lot', () => {
    expect(conformite).toContain('**Of the lot or pre-existing (L891).**');
    expect(conformite).toMatch(/\*\*of the lot\*\*: the lot's commits change the lines/);
    expect(conformite).toMatch(/\*\*pre-existing\*\*: the lot's commits do not touch it/);
    expect(conformite).toContain('`git show <base>:<file>`');
    expect(conformite).toContain('A finding you cannot sort counts as of the lot');
  });

  it('seuls les constats du lot font le verdict ; un préexistant ne bloque jamais et devient un lot à part', () => {
    expect(conformite).toContain('Only the findings of the lot make the verdict.');
    expect(conformite).toContain('A pre-existing defect never blocks the lot, whatever its rank');
    const sortie = entre(ux, '## Output', '## Do not');
    expect(sortie).toMatch(/\*\*Pre-existing defects\*\*.*`raf add "… \(pre-existing, seen in the UX review of <lot>\)"` line per blocking or major one, without `--parent`/);
    expect(entre(ux, '## Short reply', '## Worst-case data')).toContain('`Pre-existing: <n> — <the lots to add, by their first words>`');
  });

  it('dès la 2e revue, un majeur sur un point inchangé et non relevé suit en suite ; un bloquant du lot bloque toujours', () => {
    expect(conformite).toContain('From the second review on, check the points of the previous review first.');
    expect(conformite).toContain('is a follow-up for the lead and does not block. A blocking finding of the lot blocks even then.');
  });

  it('le verdict nomme le rang de la revue, pour compter les revues par lot visible (cible ≤ 2)', () => {
    expect(conformite).toContain('`compliant — conformity review 2 — 1 pre-existing defect proposed as a lot`');
    expect(conformite).toContain('(target: 2 at most)');
  });

  it('la skill lead verse les préexistants en lots à part, jamais dans la correction du lot', () => {
    const lead = plat('skills/lead/SKILL.md');
    expect(lead).toContain('**A UX review that converges (L891).**');
    expect(lead).toContain('A pre-existing blocking or major defect never sends the lot back');
    expect(lead).toContain('never as a fix of this lot');
    expect(lead).toContain('Give the reviewer the lot id and its base sha');
    expect(lead).toContain('(target: 2 at most)');
  });

  it('docs/skills.md décrit le tri et la ligne Pre-existing: de la réponse courte', () => {
    const doc = plat('docs/skills.md');
    expect(doc).toContain('**Of the lot or pre-existing (L891):**');
    expect(doc).toContain('`Pre-existing:` in conformity mode and the UX step');
  });
});
