import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { AGENTS_DIR } from '../src/skills.js';
import { tempDir } from './helpers.js';
import { writeJournal, writeWave } from './perf-helpers.js';
import { runVague } from './journaux-de-vague.js';

describe('R8 — la mesure « sessions ux par lot visible »', () => {
  const perf = async (c: { root: string }) => {
    const out: string[] = [];
    await runVague(['perf', '--json'], { cwd: c.root, env: { RAF_TODAY: '2026-10-16' }, out: (l) => out.push(l), err: () => {}, now: () => new Date('2026-10-16T10:00:00') });
    return JSON.parse(out.join('\n'));
  };
  const ctx = () => {
    const root = tempDir();
    const runs = join(root, '.cadence', 'runs');
    mkdirSync(runs, { recursive: true });
    writeWave(runs, 'w1', '2026-10-01T08:00:00');
    return { root, runs };
  };

  it('R8 — 3 sessions ux sur 2 lots visibles = 1,5 (formule inchangée)', async () => {
    const c = ctx();
    const day = '2026-10-12';
    const steps = (...k: string[]) => [{ kind: 'implement', ended: `${day}T09:00:00` }, ...k.map((kind) => ({ kind, ended: `${day}T10:00:00` }))];
    writeJournal(c.runs, 'w1', 'alpha', 'L1', { status: 'ready', visible: true, steps: steps('spec', 'maquette', 'review', 'ux') });
    writeJournal(c.runs, 'w1', 'alpha', 'L2', { status: 'ready', visible: true, steps: steps('review', 'ux', 'fix', 'review', 'ux') });
    expect((await perf(c)).interventions.ux.current).toBe(1.5);
  });

  it('R8 — fenêtre sans lot visible rendu : aucune valeur, pas de division par zéro', async () => {
    const c = ctx();
    writeJournal(c.runs, 'w1', 'alpha', 'L1', { status: 'ready', visible: false, steps: [{ kind: 'implement', ended: '2026-10-12T09:00:00' }, { kind: 'ux', ended: '2026-10-12T10:00:00' }] });
    const v = (await perf(c)).interventions.ux.current;
    expect(v === null || v === undefined).toBe(true);
  });
});

describe('agents — la maquette légère est dite dans les deux agents', () => {
  it('R4/R10 — spec-writer.md et ux-reviewer.md décrivent les captures actuel-* d\'une maquette légère', () => {
    for (const a of ['ux-reviewer']) { // L856 : spec-writer retiré avec les vagues
      const text = readFileSync(join(AGENTS_DIR, `${a}.md`), 'utf8');
      expect(text, a).toContain('actuel-<état>-<largeur>.png');
    }
  });
});
