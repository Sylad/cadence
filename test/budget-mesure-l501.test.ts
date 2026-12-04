import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';

import { percentile } from '../src/perf/percentile.js';
import { tempDir } from './helpers.js';
import { writeJournal, writeWave } from './perf-helpers.js';
import { runVague } from './journaux-de-vague.js';

// L501 : le budget par défaut d'un lot vient du p90 des tokens par estimate de `cadence perf` (14 jours glissants), borné, et le --dry-run dit d'où il vient.
const TODAY = '2026-10-16';
const at = (time: string, day = '2026-10-14') => `${day}T${time}`;

/** Un dossier de projets avec runs : `alpha` porte `n` lots d'estimate `estimate`, chacun rendu avec les tokens donnés (jour par jour si `days` est donné). */
function folder(totals: number[], opts: { estimate?: number; days?: string[]; spec?: boolean } = {}): { dir: string; runs: string } {
  const dir = tempDir();
  const runs = join(dir, '.cadence', 'runs');
  mkdirSync(runs, { recursive: true });
  writeWave(runs, 'w1', at('08:00:00', '2026-10-01'));
  mkdirSync(join(dir, 'alpha', '.cadence'), { recursive: true });
  const body = totals.map((_, i) => `  - id: L${i + 1}\n    title: "t"\n    status: done\n    estimate: ${opts.estimate ?? 0.5}`).join('\n');
  writeFileSync(join(dir, 'alpha', '.cadence', 'raf.yaml'), `version: 1\nproject: "alpha"\nprefix: L\nlots:\n${body}\n`);
  totals.forEach((counted, i) => {
    const day = opts.days?.[i] ?? '2026-10-14';
    const steps = [...(opts.spec ? [{ kind: 'spec', ended: at('08:30:00', day), counted: 1 }] : []), { kind: 'implement', ended: at('09:00:00', day), counted: counted - (opts.spec ? 1 : 0) }];
    writeJournal(runs, 'w1', 'alpha', `L${i + 1}`, { status: 'ready', steps });
  });
  return { dir, runs };
}
async function perf(dir: string) {
  const out: string[] = [];
  await runVague(['perf', '--json'], { cwd: dir, env: { RAF_TODAY: TODAY }, out: (l) => out.push(l), err: () => {}, now: () => new Date(`${TODAY}T10:00:00`) });
  return JSON.parse(out.join('\n')) as any;
}
const tenTotals = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map((k) => k * 1000);

describe('cadence perf — p90 des tokens par estimate (L501)', () => {
  it('R1 — chaque classe d’estimate porte le p90 (rang le plus proche) des tokens de ses lots rendus sur les 14 jours des deux fenêtres, et leur nombre', async () => {
    // 5 lots dans la fenêtre précédente (07-13-10), 5 dans la courante : le p90 les prend ensemble.
    const days = ['2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12', '2026-10-14', '2026-10-14', '2026-10-15', '2026-10-15', '2026-10-16'];
    const { dir } = folder(tenTotals, { days });
    const data = await perf(dir);
    expect(data.tokens.byEstimate['0.5'].p90).toBe(900_000);
    expect(data.tokens.byEstimate['0.5'].p90Lots).toBe(10);
  });

  it('R1 — un lot rendu avant les 14 jours n’entre pas dans le p90 (fenêtre glissante)', async () => {
    const { dir } = folder([5_000_000, ...tenTotals.slice(0, 5)], { days: ['2026-09-20', '2026-10-14', '2026-10-14', '2026-10-14', '2026-10-14', '2026-10-14'] });
    const data = await perf(dir);
    expect(data.tokens.byEstimate['0.5'].p90).toBe(500_000);
    expect(data.tokens.byEstimate['0.5'].p90Lots).toBe(5);
  });
});

describe('percentile (L501)', () => {
  it('R1 — rang le plus proche : vide → null, une valeur → elle-même, 10 valeurs → la 9e, 11 valeurs → la 10e, ordre d’entrée sans effet', () => {
    expect(percentile([], 0.9)).toBeNull();
    expect(percentile([7], 0.9)).toBe(7);
    expect(percentile([10, 1, 9, 2, 8, 3, 7, 4, 6, 5], 0.9)).toBe(9);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0.9)).toBe(10);
  });
});
