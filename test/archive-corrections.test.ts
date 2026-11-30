import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan.js';
import { gitRepo } from './helpers.js';

const root = new URL('..', import.meta.url).pathname;

describe('L396 — corrections de revue', () => {

  it("R15 — les briefs d'implémentation, de fiche et de revue interdisent de lire l'archive", () => {
    for (const f of ['templates/orchestrate/implement.md', 'templates/orchestrate/spec.md', 'templates/orchestrate/spec-back.md', 'agents/code-reviewer.md']) {
      expect(readFileSync(join(root, f), 'utf8'), f).toMatch(/never read `\.cadence\/archive\//);
    }
  });

  it("R16 — raf archive prévient quand plan.onWrite republie le plan : l'historique publié doit lire l'archive", async () => {
    const dir = gitRepo();
    const lines: string[] = [];
    const errs: string[] = [];
    const plan = Plan.create(join(dir, '.cadence/raf.yaml'), 'demo', 'L', '2025-01-01');
    plan.add('un', '2025-01-01');
    plan.setStatus('L1', 'done', '2025-06-10', { force: true });
    plan.save();
    writeFileSync(join(dir, 'cadence.yaml'), "plan:\n  path: .cadence/raf.yaml\n  onWrite:\n    command: 'cp .cadence/raf.yaml publie.yaml'\n    files: [publie.yaml]\n");
    const io = { cwd: dir, env: { RAF_TODAY: '2026-10-28' }, out: (l: string) => lines.push(l), err: (l: string) => errs.push(l), now: () => new Date('2026-10-28T10:00:00') };
    expect(await run(['archive'], io)).toBe(0);
    expect(errs.join('\n')).toMatch(/plan\.onWrite.*\.cadence\/archive\/\*\.yaml/);
    errs.length = 0;
    expect(await run(['archive'], io)).toBe(0); // rien à archiver : pas d'avertissement
    expect(errs.join('\n')).toBe('');
  });
});
