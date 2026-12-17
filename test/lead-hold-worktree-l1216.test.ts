import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { runNamedBy } from '../src/registre/registry.js';
import { slotsLine } from '../src/registre/status.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1216 (suite de L1204, issue #83) : un run L304 du dépôt mapui tourne dans son worktree mapui-dev. `lead hold revue-L304-mapui-dev` sans
// --projet n'était pas reconnu (l'étiquette cite mapui-dev, le run n'était comparé qu'à son dépôt mapui) : le hold était pris et le run comptait
// deux fois dans les créneaux. Le nom du dossier d'où tourne un run (worktree ou clone) ramène désormais à ce run.

describe('runNamedBy : le nom du worktree d\'un run le désigne (L1216)', () => {
  const r1 = { id: 'r1', repo: '/lead/mapui-dev', depot: '/lead/mapui', lot: 'L304' };
  const projects = ['mapui', 'mapui-dev'];

  it('la preuve rejouée : revue-L304-mapui et revue-L304-mapui-dev rendent le même run r1', () => {
    expect(runNamedBy('revue-L304-mapui', [r1], { projects })).toBe(r1);
    expect(runNamedBy('revue-L304-mapui-dev', [r1], { projects })).toBe(r1);
    // le dossier n'est pas un projet du lead (clone .bb-, worktree hors du dossier du lead) : son nom le désigne quand même
    expect(runNamedBy('revue-L304-mapui-dev', [r1], { projects: ['mapui'] })).toBe(r1);
    expect(runNamedBy('revue-L304-mapui-dev', [r1])).toBe(r1);
  });

  it('un autre dépôt ou un autre worktree n\'est pas désigné', () => {
    expect(runNamedBy('revue-L304-cadence', [r1], { projects: [...projects, 'cadence'] })).toBeUndefined();
    expect(runNamedBy('revue-L304-mapui-qa', [r1], { projects: [...projects, 'mapui-qa'] })).toBeUndefined();
  });

  it('le même lot vivant dans un dépôt et dans un dossier d\'un autre dépôt du même nom : le dépôt nommé passe avant le dossier', () => {
    const propre = { id: 'r2', repo: '/lead/mapui-dev', depot: '/lead/mapui-dev', lot: 'L304' };
    const wt = { id: 'r1', repo: '/autre/mapui-dev', depot: '/lead/mapui', lot: 'L304' };
    expect(runNamedBy('revue-L304-mapui-dev', [wt, propre], { projects })).toBe(propre);
    expect(runNamedBy('revue-L304-mapui', [wt, propre], { projects })).toBe(wt);
  });

  it('un worktree de mapui qui porte le nom d\'un autre projet : refus prudent par le nom, --projet tranche par le chemin', () => {
    const wt = { id: 'r1', repo: '/ailleurs/cadence', depot: '/lead/mapui', lot: 'L304' };
    expect(runNamedBy('revue-L304-cadence', [wt], { projects: ['mapui', 'cadence'] })).toBe(wt);
    expect(runNamedBy('revue-L304', [wt], { repo: '/lead/cadence' })).toBeUndefined();
    expect(runNamedBy('revue-L304', [wt], { repo: '/lead/mapui' })).toBe(wt);
  });

  it('l\'id d\'un run le désigne toujours, quel que soit le dossier cité', () => {
    expect(runNamedBy('revue-r1-cadence', [r1], { projects: ['cadence'] })).toBe(r1);
  });
});

let home: string, dir: string, before: string | undefined;
const NOW = new Date('2026-12-17T10:00:00Z');
const RUN = '20261217100000-9';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });

beforeEach(() => {
  dir = tempDir();
  home = join(dir, 'home');
  before = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
  writeFileSync(join(dir, 'cadence.yaml'), 'priority: [mapui, cadence]\n');
  for (const p of ['mapui', 'cadence']) {
    mkdirSync(join(dir, p, '.cadence'), { recursive: true });
    writeFileSync(join(dir, p, '.cadence', 'raf.yaml'), 'lots: []\n');
    git(join(dir, p), 'init', '-q');
    git(join(dir, p), '-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.');
    git(join(dir, p), '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  }
  git(join(dir, 'mapui'), 'worktree', 'add', '-q', '--detach', join(dir, 'mapui-dev'));
});
afterEach(() => {
  process.env.CADENCE_HOME = before;
  reap();
});

async function cad(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-17' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => NOW });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const free = () => slotsLine(3, NOW).free;

describe('lead hold : un run tournant dans le worktree mapui-dev de mapui (L1216, issue #83)', () => {
  it.each([
    ['état avec depot', true],
    ['état sans depot (version d\'avant)', false],
  ])('%s : revue-L304-mapui-dev est refusé, le run ne compte qu\'une fois', async (_t, avecDepot) => {
    writeRun(home, dir, RUN, { lot: 'L304', repo: join(dir, 'mapui-dev'), ...(avecDepot ? { depot: join(dir, 'mapui') } : {}) });
    expect(free()).toBe(2);
    for (const argv of [['revue-L304-mapui-dev'], ['revue-L304-mapui'], ['revue-L304', '--projet', 'mapui-dev']]) {
      const r = await cad('lead', 'hold', ...argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.err).toContain(`nomme le cadence run vivant ${RUN} (lot L304) de mapui :`);
      // le dépôt est cité : pas le conseil d'une session dont le dépôt n'est pas connu
      expect(r.err).not.toContain('une session d\'un autre dépôt');
    }
    expect(free()).toBe(2);
    // une session d'un autre dépôt passe toujours, et prend un créneau
    expect((await cad('lead', 'hold', 'revue-L304-cadence')).code).toBe(0);
    expect(free()).toBe(1);
  });
});
