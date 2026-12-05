// L973 (D-30 du 30-11, compte pro) : `cadence perf` lancé dans un dépôt répondait « aucun plan sous … » et rendait n/d partout — il ne cherchait
// des projets que dans les sous-dossiers. Lancé dans un dépôt (racine ou sous-dossier), perf lit le plan de ce dépôt, où qu'il soit déclaré.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { tempDir } from './helpers.js';

const TODAY = '2026-11-24';
const FIXTURES = join(import.meta.dirname, 'fixtures', 'run-etats-l795');
const FINS = JSON.parse(readFileSync(join(FIXTURES, 'fins.json'), 'utf8')) as Record<string, string>;
const GRID = 'perf:\n  prices:\n    opus: { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 30 }\n  currency: "$"\n';
const LOTS = [{ id: 'L805', finished: '2026-11-23' }, { id: 'L798', finished: '2026-11-20' }, { id: 'L765', finished: '2026-11-18' }, { id: 'L804', finished: '2026-11-23' }, { id: 'L900', finished: '2026-11-21' }];
const PLAN = `version: 1\nproject: "alpha"\nprefix: L\nlots:\n${LOTS.map((l) => `  - id: ${l.id}\n    title: "t"\n    status: done\n    estimate: 1\n    created: 2026-11-10\n    finished: ${l.finished}`).join('\n')}\n`;

// Le plan hérité docs/plan/raf.yaml n'est plus lu depuis 3.1.0 (L1040) : deux emplacements restent.
type Layout = 'défaut' | 'déclaré';
const PLAN_FILE: Record<Layout, string> = { défaut: '.cadence/raf.yaml', déclaré: 'gestion/feuille.yaml' };

/** Un dépôt `alpha` (avec un sous-dossier src/lib) dont le plan est à l'emplacement `layout`, et les états de cadence run à côté de lui (.cadence-run). */
function depot(layout: Layout, grid: 'depot' | 'dossier' = 'dossier'): string {
  const parent = tempDir();
  const repo = join(parent, 'alpha');
  mkdirSync(join(repo, 'src', 'lib'), { recursive: true });
  const file = join(repo, PLAN_FILE[layout]);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, PLAN);
  const conf = [layout === 'déclaré' ? `plan: ${PLAN_FILE[layout]}\n` : '', grid === 'depot' ? GRID : ''].join('');
  if (conf) writeFileSync(join(repo, 'cadence.yaml'), conf);
  if (grid === 'dossier') writeFileSync(join(parent, 'cadence.yaml'), GRID);
  const runDir = join(parent, '.cadence-run');
  mkdirSync(runDir);
  for (const f of readdirSync(FIXTURES).filter((x) => x.startsWith('alpha-'))) {
    writeFileSync(join(runDir, f), readFileSync(join(FIXTURES, f), 'utf8').replaceAll('@PARENT@', parent));
    const t = new Date(FINS[f]);
    utimesSync(join(runDir, f), t, t);
  }
  return repo;
}

async function perf(cwd: string, args: string[] = []) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(['perf', '--json', ...args], { cwd, env: { RAF_TODAY: TODAY }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(`${TODAY}T12:00:00`) });
  return { code, err, data: code === 0 ? (JSON.parse(out.join('\n')) as any) : null };
}

/** Les indicateurs que le plan et les runs du dépôt remplissent (mêmes valeurs que perf lancé du dossier des projets, perf-runs-l795). */
function expectMeasured(data: any): void {
  expect(data.throughput.ready.current).toBe(3);
  expect(data.throughput.delivered.current).toBe(5);
  expect(data.corrections.medianPasses.current).toBe(1);
  expect(data.durations.run.lots.current).toBe(5);
  expect(data.cost.perDelivered.lots.current).toBe(4);
}

describe('cadence perf lancé dans un dépôt lit le plan de ce dépôt (L973)', () => {
  for (const layout of ['défaut', 'déclaré'] as const) {
    for (const where of ['racine', 'sous-dossier'] as const) {
      it(`plan ${PLAN_FILE[layout]}, lancé depuis ${where === 'racine' ? 'la racine du dépôt' : 'src/lib'}`, async () => {
        const repo = depot(layout);
        const { code, err, data } = await perf(where === 'racine' ? repo : join(repo, 'src', 'lib'));
        expect(code).toBe(0);
        expect(err.join('\n')).not.toMatch(/aucun plan/);
        expectMeasured(data);
      });
    }
  }

  it('le même dépôt lu depuis le dossier des projets donne les mêmes indicateurs', async () => {
    const repo = depot('défaut');
    const fromRepo = await perf(repo);
    const fromFolder = await perf(dirname(repo));
    expect(fromRepo.data).toEqual(fromFolder.data);
  });

  it('le dossier passé en argument est lu comme le dossier courant : `cadence perf src` dans un dépôt', async () => {
    const repo = depot('défaut');
    const { code, data } = await perf(dirname(repo), ['alpha/src']);
    expect(code).toBe(0);
    expectMeasured(data);
  });

  it('la grille de prix déclarée dans le cadence.yaml du dépôt est lue (sans grille dans le dossier au-dessus)', async () => {
    const repo = depot('déclaré', 'depot');
    const { code, err, data } = await perf(join(repo, 'src'));
    expect(code).toBe(0);
    expect(data.cost.currency).toBe('$');
    expect(err.join('\n')).not.toMatch(/aucun plan/);
  });

  it('lancé dans une copie de travail git du dépôt, perf lit le dépôt principal, dont cadence run tient les états', async () => {
    const repo = depot('défaut');
    const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'add', '-A');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-q', '-m', 'init');
    const worktree = join(dirname(repo), '.cadence-run', 'alpha-copie');
    git('worktree', 'add', '-q', worktree);
    const { code, data } = await perf(join(worktree, 'src'));
    expect(code).toBe(0);
    expectMeasured(data);
  });

  it('un dossier sans projet ni dépôt au-dessus garde son refus', async () => {
    const dir = tempDir();
    const { code, err } = await perf(dir);
    expect(code).toBe(1);
    expect(err.join('\n')).toMatch(/aucun projet ni état de cadence run/);
  });
});
