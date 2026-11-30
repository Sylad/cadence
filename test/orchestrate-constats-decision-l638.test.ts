import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { run } from '../src/cli.js';
import { tempDir } from './helpers.js';
import { writeJournal, writeWave } from './perf-helpers.js';
import { runVague } from './journaux-de-vague.js';

describe('R2 — cadence perf donne le taux de constats écartés par vague', () => {
  const TODAY = '2026-10-26';
  const CUR = '2026-10-22';
  const step = (extra: object) => ({ kind: 'review', model: 'sonnet', started: `${CUR}T10:00:00`, ended: `${CUR}T10:30:00`, counted: 1000, ...extra });
  function ctx() {
    const root = tempDir();
    const runs = join(root, '.cadence', 'runs');
    mkdirSync(runs, { recursive: true });
    writeWave(runs, 'w1', '2026-10-01T08:00:00');
    writeWave(runs, 'w2', '2026-10-02T08:00:00');
    const dec = (decision: string) => ({ texte: 't', gravite: 'majeur', rang: 2, decision });
    writeJournal(runs, 'w1', 'alpha', 'L1', { steps: [step({ constatsRevue: [dec('compte'), dec('ecarte-inchange'), dec('ecarte-inchange'), dec('compte')] })] });
    writeJournal(runs, 'w2', 'alpha', 'L2', { steps: [step({ constatsRevue: [dec('compte')] }), step({})] });
    return root;
  }
  const perf = async (root: string, ...args: string[]) => {
    const out: string[] = [];
    await runVague(['perf', ...args], { cwd: root, env: { RAF_TODAY: TODAY }, out: (l) => out.push(l), err: () => {}, now: () => new Date(`${TODAY}T10:00:00`) });
    return out;
  };
  it('R2 — --json : constats et écartés de la fenêtre, et de chaque vague', async () => {
    const data = JSON.parse((await perf(ctx(), '--json')).join('\n'));
    expect(data.ecartes.current).toMatchObject({ constats: 5, ecartes: 2 });
    expect(data.ecartes.current.taux).toBeCloseTo(0.4);
    expect(data.ecartes.current.vagues).toEqual([{ wave: 'w1', constats: 4, ecartes: 2, taux: 0.5 }, { wave: 'w2', constats: 1, ecartes: 0, taux: 0 }]);
  });
  it('R2 — le rapport lisible le dit ; rien sans constat gardé (journal d’avant L638)', async () => {
    const text = (await perf(ctx())).join('\n');
    expect(text).toMatch(/constats de revue écartés par L622 et L646 : 2 sur 5 \(40 % ; précédente n\/d\)/);
    expect(text).toMatch(/w1 : 2 sur 4 \(50 %\)/);
    const root = tempDir();
    mkdirSync(join(root, '.cadence', 'runs'), { recursive: true });
    writeWave(join(root, '.cadence', 'runs'), 'w1', '2026-10-01T08:00:00');
    writeJournal(join(root, '.cadence', 'runs'), 'w1', 'alpha', 'L1', { steps: [step({})] });
    const none = (await perf(root)).join('\n');
    expect(none).not.toContain('constats de revue écartés');
    expect(JSON.parse((await perf(root, '--json')).join('\n')).ecartes.current).toEqual({ constats: 0, ecartes: 0, taux: null, vagues: [] });
  });
  it('R2 — le libellé n’attribue pas à L622 seul un taux fait de mineurs repris écartés (ecarte-deja-note)', async () => {
    const root = tempDir();
    const runs = join(root, '.cadence', 'runs');
    mkdirSync(runs, { recursive: true });
    writeWave(runs, 'w1', '2026-10-01T08:00:00');
    writeJournal(runs, 'w1', 'alpha', 'L1', { steps: [step({ constatsRevue: [{ texte: 't', gravite: 'mineur', rang: 2, decision: 'ecarte-deja-note' }, { texte: 'u', gravite: 'majeur', rang: 2, decision: 'compte' }] })] });
    const text = (await perf(root)).join('\n');
    expect(text).toContain('constats de revue écartés par L622 et L646 : 1 sur 2 (50 %');
    expect(text).not.toMatch(/écartés par L622 :/);
  });
  it('R2 — des constatsRevue illisibles (null, texte, décision inconnue, pas un tableau) sont ignorés sans faire échouer perf', async () => {
    const root = tempDir();
    const runs = join(root, '.cadence', 'runs');
    mkdirSync(runs, { recursive: true });
    writeWave(runs, 'w1', '2026-10-01T08:00:00');
    writeJournal(runs, 'w1', 'alpha', 'L1', { steps: [step({ constatsRevue: [null, 'x', { decision: 'autre' }, { decision: 'ecarte-inchange' }] }), step({ constatsRevue: 'pas un tableau' })] });
    expect(JSON.parse((await perf(root, '--json')).join('\n')).ecartes.current).toMatchObject({ constats: 1, ecartes: 1, taux: 1 });
  });
  it('R2 — docs/perf.md liste la clé ecartes de --json', () => {
    const line = readFileSync(join(__dirname, '..', 'docs', 'perf.md'), 'utf8').split('\n').find((l) => l.startsWith('- **`--json`**')) ?? '';
    expect(line).toMatch(/[ ,]ecartes[:,} ]/);
  });
});
