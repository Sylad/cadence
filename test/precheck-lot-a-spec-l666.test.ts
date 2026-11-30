import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// L666 (correction) : la moitié « le precheck liste les cas limites avant la spec » ne jouait que sur un lot qui cite un constat ou un autre lot ;
// un lot à étape de spec (`screen:` ou `spec: true`) sans commit passe désormais par le precheck, même quand il n'a rien à retrouver.
const root = join(__dirname, '..');
const plat = (f: string) => readFileSync(join(root, f), 'utf8').replace(/\s+/g, ' ');

describe('L666 — le precheck d\'un lot à étape de spec', () => {
  it('R8 — la documentation suit : critère du precheck étendu aux lots à spec, section des cas limites gardée à la troncature, lecture jointe à chaque passe de spec', () => {
    const spec = plat('docs/orchestrate-spec.md');
    expect(spec).not.toContain('the end `[…tronqué]` included');
    expect(spec).toMatch(/Edge cases of the rule:[^.]*(kept|survives)[^.]*(cut|truncat)/i);
    expect(spec).toMatch(/precheck: local[^.]*(no reading|not stored|is not kept)/i);
    expect(plat('docs/orchestrate-cycle.md')).toMatch(/spec step[^.]*pre-check|pre-check[^.]*spec step/i);
    expect(plat('docs/concepts.md')).toMatch(/spec step[^.]*precheck|precheck[^.]*spec step/i);
    expect(plat('CHANGELOG.md')).toMatch(/L666[^\n]*spec step/);
    expect(plat('src/orchestrate/state.ts')).not.toContain('jamais à une reprise ni à une correction');
  });
});
