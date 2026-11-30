import { describe, expect, it } from 'vitest';
import { readOrchestrateConfig } from '../src/config.js';
import { tempDir } from './helpers.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

describe('escalade de modèle avant de rendre un lot (L337)', () => {
  it('R1 — orchestrate.escalation: { model } est lu tel quel, absent = pas d\'escalade, une forme invalide est refusée', () => {
    const read = (yaml: string) => {
      const dir = tempDir();
      const file = join(dir, 'cadence.yaml');
      writeFileSync(file, yaml);
      return readOrchestrateConfig(file);
    };
    expect(read('orchestrate: {}\n').escalation).toBeUndefined();
    expect(read('orchestrate:\n  escalation:\n    model: fable\n').escalation).toEqual({ model: 'fable' });
    expect(read('orchestrate:\n  escalation:\n    model: claude-opus-4-7\n').escalation).toEqual({ model: 'claude-opus-4-7' });
    expect(() => read('orchestrate:\n  escalation: fable\n')).toThrow(/escalation/);
    expect(() => read('orchestrate:\n  escalation: {}\n')).toThrow(/escalation\.model/);
    expect(() => read('orchestrate:\n  escalation:\n    model: ""\n')).toThrow(/escalation\.model/);
    expect(() => read('orchestrate:\n  escalation:\n    model: fable\n    effort: max\n')).toThrow(/escalation\.effort inconnu/);
  });
});

describe('L337 R11 — la documentation suit', () => {
  const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

  it('R11 — docs/orchestrate-cycle.md, docs/perf.md, le skill lead et le CHANGELOG décrivent l\'escalade', () => {
    expect(read('docs/orchestrate-cycle.md')).toMatch(/orchestrate\.escalation[\s\S]*claude --model/);
    expect(read('docs/perf.md')).toContain('escalades de modèle');
    expect(read('skills/lead/SKILL.md')).toMatch(/rendu malgré l'escalade[\s\S]*arbitration/);
    expect(read('CHANGELOG.md').split('## [1.11.0]')[0]).toContain('orchestrate.escalation');
  });
});
