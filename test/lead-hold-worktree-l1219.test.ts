import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { runNamedBy } from '../src/registre/registry.js';
import { slotsLine } from '../src/registre/status.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1219 (suite de L1216, issue #83, défaut Codex) : L304 de mapui tourne dans mapui, L305 de mapui dans son worktree externe mapui-dev.
// `lead hold revue-L304-mapui-dev` : le nom du dossier du second run masquait « mapui » (le plus long nom d'abord) et n'était comparé qu'aux
// dossiers des runs, pas ramené à leur dépôt : le run L304 n'était plus reconnu, le hold passait et le run comptait deux fois.
// Le nom du dossier d'un run vivant désigne désormais le dépôt de ce run, pour tout lot de ce dépôt.

describe('runNamedBy : le worktree d\'un autre run du même dépôt désigne ce dépôt (L1219)', () => {
  const r1 = { id: 'r1', repo: '/lead/mapui', depot: '/lead/mapui', lot: 'L304' };
  const r2 = { id: 'r2', repo: '/work/mapui-dev', depot: '/lead/mapui', lot: 'L305' };

  it('la preuve Codex : r1 seul ou avec r2, revue-L304-mapui-dev rend r1', () => {
    expect([1, 2].map((n) => runNamedBy('revue-L304-mapui-dev', [r1, r2].slice(0, n), { projects: ['mapui'] })?.id)).toEqual(['r1', 'r1']);
    // l'ordre des runs ne change rien, ni l'absence de projets connus
    expect(runNamedBy('revue-L304-mapui-dev', [r2, r1], { projects: ['mapui'] })).toBe(r1);
    expect(runNamedBy('revue-L304-mapui-dev', [r2, r1])).toBe(r1);
  });

  it('la preuve de la relecture Claude : B lancé d\'un worktree, sans depot dans son état non plus', () => {
    const B = { id: 'rB', repo: '/wt/mapui-dev', depot: '/lead/mapui', lot: 'L12' };
    const A = { id: 'rA', repo: '/lead/mapui', depot: '/lead/mapui', lot: 'L304' };
    expect(runNamedBy('revue-L304-mapui-dev', [A, B], { projects: ['mapui', 'cadence'] })).toBe(A);
  });

  it('le worktree d\'un run d\'un AUTRE dépôt ne désigne pas mapui', () => {
    const autre = { id: 'r3', repo: '/work/mapui-dev', depot: '/lead/cadence', lot: 'L305' };
    expect(runNamedBy('revue-L304-mapui-dev', [r1, autre], { projects: ['mapui', 'cadence'] })).toBeUndefined();
    // et l'étiquette qui cite mapui le désigne toujours
    expect(runNamedBy('revue-L304-mapui', [r1, autre], { projects: ['mapui', 'cadence'] })).toBe(r1);
  });

  it('un worktree qui n\'est pas cité ne désigne rien : revue-L304-mapui-qa passe', () => {
    expect(runNamedBy('revue-L304-mapui-qa', [r1, r2], { projects: ['mapui', 'mapui-qa'] })).toBeUndefined();
  });

  it('le lot de r2 n\'est pas celui de r1 : revue-L306-mapui-dev ne désigne aucun run', () => {
    expect(runNamedBy('revue-L306-mapui-dev', [r1, r2], { projects: ['mapui'] })).toBeUndefined();
  });

  it('un dépôt mapui-dev qui sert lui-même L304 passe avant le worktree mapui-dev de mapui', () => {
    const propre = { id: 'r4', repo: '/lead/mapui-dev', depot: '/lead/mapui-dev', lot: 'L304' };
    expect(runNamedBy('revue-L304-mapui-dev', [r1, r2, propre], { projects: ['mapui', 'mapui-dev'] })).toBe(propre);
    expect(runNamedBy('revue-L304-mapui', [r1, r2, propre], { projects: ['mapui', 'mapui-dev'] })).toBe(r1);
  });

  it('un projet mapui-dev du lead homonyme du worktree : refus prudent par le nom, --projet tranche par le chemin', () => {
    expect(runNamedBy('revue-L304-mapui-dev', [r1, r2], { projects: ['mapui', 'mapui-dev'] })).toBe(r1);
    expect(runNamedBy('revue-L304', [r1, r2], { repo: '/lead/mapui-dev' })).toBeUndefined();
    expect(runNamedBy('revue-L304', [r1, r2], { repo: '/lead/mapui' })).toBe(r1);
  });
});

let home: string, dir: string, before: string | undefined;
const NOW = new Date('2026-12-17T10:00:00Z');
const RUN_A = '20261217100000-1';
const RUN_B = '20261217100000-2';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });

beforeEach(() => {
  dir = tempDir();
  home = join(dir, 'home');
  before = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
  const lead = join(dir, 'lead');
  mkdirSync(lead, { recursive: true });
  writeFileSync(join(lead, 'cadence.yaml'), 'priority: [mapui, cadence]\n');
  for (const p of ['mapui', 'cadence']) {
    mkdirSync(join(lead, p, '.cadence'), { recursive: true });
    writeFileSync(join(lead, p, '.cadence', 'raf.yaml'), 'lots: []\n');
    git(join(lead, p), 'init', '-q');
    git(join(lead, p), '-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.');
    git(join(lead, p), '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  }
  // le worktree externe : hors du dossier du lead
  git(join(lead, 'mapui'), 'worktree', 'add', '-q', '--detach', join(dir, 'work', 'mapui-dev'));
});
afterEach(() => {
  process.env.CADENCE_HOME = before;
  reap();
});

async function cad(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: join(dir, 'lead'), env: { RAF_TODAY: '2026-12-17' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => NOW });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const free = () => slotsLine(4, NOW).free;

describe('lead hold : L304 dans mapui, L305 dans le worktree externe mapui-dev (L1219, issue #83)', () => {
  it.each([
    ['états avec depot', true],
    ['états sans depot (version d\'avant)', false],
  ])('%s : revue-L304-mapui-dev est refusé, aucun run ne compte deux fois', async (_t, avecDepot) => {
    const mapui = join(dir, 'lead', 'mapui');
    writeRun(home, dir, RUN_A, { lot: 'L304', repo: mapui, ...(avecDepot ? { depot: mapui } : {}) });
    writeRun(home, dir, RUN_B, { lot: 'L305', repo: join(dir, 'work', 'mapui-dev'), ...(avecDepot ? { depot: mapui } : {}) });
    expect(free()).toBe(2);
    const r = await cad('lead', 'hold', 'revue-L304-mapui-dev');
    expect(r.code).toBe(2);
    expect(r.err).toContain(`nomme le cadence run vivant ${RUN_A} (lot L304) de mapui :`);
    expect(free()).toBe(2);
    // L305 aussi, par le nom de son propre worktree ou par son dépôt
    for (const label of ['revue-L305-mapui-dev', 'revue-L305-mapui']) {
      const r5 = await cad('lead', 'hold', label);
      expect(r5.code, label).toBe(2);
      expect(r5.err, label).toContain(`nomme le cadence run vivant ${RUN_B} (lot L305) de mapui :`);
    }
    expect(free()).toBe(2);
    // une session d'un autre dépôt passe toujours, et prend un créneau
    expect((await cad('lead', 'hold', 'revue-L304-cadence')).code).toBe(0);
    expect(free()).toBe(1);
  });
});
