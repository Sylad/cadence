import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// L666 : le contrat de réponse du lead — cas limites listés par le precheck, réponse du lead devenue règle avec ses cas limites, avant la spec.
const root = join(__dirname, '..');
const plat = (f: string) => readFileSync(join(root, f), 'utf8').replace(/\s+/g, ' ');

describe('L666 — cas limites de la règle et réponse du lead', () => {
  it('R1 — precheck.md demande, dans `lu`, les cas limites de la règle du lot (base absente, copie sans perte côté source)', () => {
    const t = plat('templates/orchestrate/precheck.md');
    expect(t).toMatch(/edge cases of the rule/i);
    expect(t).toContain('absent base');
    expect(t).toContain('lossless copy on the source side');
  });
  it('R4 — spec.md et spec-back.md posent la règle : une réponse du lead à une question de contrat est une règle avant la fiche', () => {
    for (const f of ['templates/orchestrate/spec.md', 'templates/orchestrate/spec-back.md']) {
      const t = plat(f);
      expect(t, f).toMatch(/answer of the lead to a contract question is a rule/);
      expect(t, f).toMatch(/absent base/);
    }
  });
  it('R5 — docs/orchestrate-spec.md et le CHANGELOG décrivent le contrat (L666)', () => {
    expect(plat('docs/orchestrate-spec.md')).toContain('L666');
    expect(plat('CHANGELOG.md')).toContain('L666');
  });
});
