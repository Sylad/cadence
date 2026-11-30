import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// L337 : l'escalade de modèle de la vague (orchestrate.escalation) est partie avec les vagues (L856). Reste celle de cadence run
// (L726, plafond de coût L971), que le skill lead et docs/concepts.md décrivent.
describe('L337 R11 — la documentation suit (L856 : escalade de cadence run)', () => {
  const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

  it('R11 — le skill lead et docs/concepts.md décrivent l\'escalade de cadence run, plus celle de la vague', () => {
    const skill = read('skills/lead/SKILL.md');
    expect(skill).toMatch(/passes to Fable[\s\S]*arbitration/);
    expect(skill).not.toContain('orchestrate.escalation');
    expect(skill).not.toContain("rendu malgré l'escalade");
    expect(read('docs/concepts.md')).toMatch(/## Escalation[\s\S]*Fable[\s\S]*L971/);
    expect(read('CHANGELOG.md').split('## [1.11.0]')[0]).toContain('orchestrate.escalation'); // l'histoire publiée reste
  });
});
