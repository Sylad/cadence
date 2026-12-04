import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';


import { tempDir } from './helpers.js';
import { claudeOut, commitFile, git, workReport, type Handler } from './session-harness.js';
import { lotSlug } from './etat-de-vague.js';
import { writeJournal, writeWave } from './perf-helpers.js';
import { docText } from './docs-text.js';
import { run } from '../src/cli.js';
import { journauxDeVague, runVague } from './journaux-de-vague.js';

const root = join(import.meta.dirname, '..');

function configFile(yaml: string): string {
  const file = join(tempDir(), 'cadence.yaml');
  writeFileSync(file, yaml);
  return file;
}

describe('sonde de cas limites (L497)', () => {

  it('R2 — le cadence.yaml de cadence se lit avec la clé orchestrate.probe (posée à true par le lead après la mise en service)', () => {
    expect(() => readPorteConfig(join(root, 'cadence.yaml'))).not.toThrow();
  });

  it('R7 — cadence corrections lit une passe fix issue de la sonde (texte « sonde de cas limites : ») et la classe sans erreur', () => {
    const runs = join(tempDir(), 'runs');
    writeWave(runs, 'w1');
    writeJournal(runs, 'w1', 'alpha', 'L1', { steps: [{ kind: 'implement' }, { kind: 'probe' }, { kind: 'fix' }, { kind: 'review' }] });
    const file = join(runs, 'w1', `${lotSlug('alpha', 'L1')}.json`);
    const journal = JSON.parse(readFileSync(file, 'utf8'));
    journal.steps[1].constats = ['sonde de cas limites : p.spec.ts > vide > rejette'];
    writeFileSync(file, JSON.stringify(journal));
    const [j] = journauxDeVague(runs);
    expect(j.steps.map((s) => s.kind)).toEqual(['implement', 'probe', 'fix', 'review']);
    expect(j.passes).toHaveLength(1);
    expect(j.passes[0].findings).toEqual(['sonde de cas limites : p.spec.ts > vide > rejette']);
  });

  it('R7 — cadence corrections ne casse pas sur un journal contenant steps[].kind = probe', () => {
    const runs = join(tempDir(), 'runs');
    writeWave(runs, 'w1');
    writeJournal(runs, 'w1', 'alpha', 'L1', { steps: [{ kind: 'implement' }, { kind: 'probe', counted: 7000 }, { kind: 'review', constats: ['x'] }, { kind: 'fix' }] });
    const [j] = journauxDeVague(runs);
    expect(j.steps.find((s) => s.kind === 'probe')?.counted).toBe(7000);
    expect(j.passes[0].findings).toEqual(['x']);
  });

  it("R7 — cadence perf compte l'étape probe à part", async () => {
    const dir = tempDir();
    const runs = join(dir, '.cadence', 'runs');
    writeWave(runs, 'w1', '2026-10-01T08:00:00.000Z');
    const at = (d: string, t: string) => `${d}T${t}.000Z`;
    for (const lot of ['L1', 'L2', 'L3', 'L4', 'L5']) {
      writeJournal(runs, 'w1', 'alpha', lot, { steps: [
        { kind: 'implement', status: 'ok', started: at('2026-10-14', '08:00:00'), ended: at('2026-10-14', '08:10:00'), counted: 40_000 },
        { kind: 'probe', status: 'ok', started: at('2026-10-14', '08:10:00'), ended: at('2026-10-14', '08:14:00'), counted: 12_000 },
        { kind: 'review', status: 'ok', started: at('2026-10-14', '08:14:00'), ended: at('2026-10-14', '08:20:00'), counted: 30_000 },
      ] });
    }
    const out: string[] = [];
    await runVague(['perf', '--json'], { cwd: dir, env: { RAF_TODAY: '2026-10-16' }, out: (l) => out.push(l), err: () => {}, now: () => new Date('2026-10-16T10:00:00') });
    const data = JSON.parse(out.join('\n'));
    expect(Object.keys(data.durations)).toEqual(expect.arrayContaining(['implement', 'probe', 'review']));
    expect(data.durations.probe.current).toBeCloseTo(4);
    expect(data.durations.implement.current).toBeCloseTo(10);
  });

  const green: Handler = (call) => claudeOut(workReport({ commits: [commitFile(call.opts.cwd, 'done.flag', 'feat(L1): a')] }));
  const rewrite = (call: Parameters<Handler>[0], test: string): void => {
    writeFileSync(join(call.opts.cwd, test), "it('R1', () => {});\n");
    git(call.opts.cwd, 'add', '--', test);
    git(call.opts.cwd, 'commit', '-q', '-m', 'probe(L1): réécrit le test scellé', '--', test);
  };
  const SCREEN = { visible: true, screen: 'page' as const };
  const CFG = { probe: true, accept: 'test -f done.flag', test: 'true' };

});
