import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('L337 R11 — la documentation suit', () => {
  const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

  it('R11 — docs/orchestrate-cycle.md, docs/perf.md, le skill lead et le CHANGELOG décrivent l\'escalade', () => {
    expect(read('docs/orchestrate-cycle.md')).toMatch(/orchestrate\.escalation[\s\S]*claude --model/);
    expect(read('docs/perf.md')).toContain('escalades de modèle');
    expect(read('skills/lead/SKILL.md')).toMatch(/rendu malgré l'escalade[\s\S]*arbitration/);
    expect(read('CHANGELOG.md').split('## [1.11.0]')[0]).toContain('orchestrate.escalation');
  });
});
