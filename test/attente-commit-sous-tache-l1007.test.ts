import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { PENDING_PLAN } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';

// L1007 : le commit de plan d'une écriture jouée depuis l'attente nommait le lot (« plan: L812 terminé ») quand seule une sous-tâche passait à done,
// ce qui faisait croire le lot clos (vécu 02-12, 435ab3bd). Le sujet nomme ce qui a changé ; le lot seulement quand le lot lui-même change.

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-02' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-02T11:00:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const subjects = (dir: string, since: string) => git(dir, 'log', '--reverse', '--format=%s', `${since}..HEAD`).split('\n').filter(Boolean);

/** L1 doing avec une sous-tâche t1 à faire ; tout commité. */
function project(): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  raf(dir, 'add', 'Lot du run');
  raf(dir, 'start', 'L1');
  expect(raf(dir, 'add', 'suite de la revue', '--parent', 'L1').code).toBe(0);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): travail');
  return dir;
}

function appliquer(dir: string, ...writes: string[][]): string[] {
  writeFileSync(join(dir, PENDING_PLAN), stringify(writes.map((argv, i) => ({ date: `2026-12-02T10:0${i}:00.000Z`, tenu: 'porte', argv }))));
  const avant = git(dir, 'rev-parse', 'HEAD');
  const r = raf(dir, 'attente', 'appliquer');
  expect(r.code, `${r.out}\n${r.err}`).toBe(0);
  return subjects(dir, avant);
}

describe('L1007 : le commit de plan nomme la sous-tâche, pas le lot, quand seule la sous-tâche change', () => {
  it('le vécu du 02-12 : done L1/t1 donne « plan: L1/t1 terminé », plus « plan: L1 terminé »', () => {
    const dir = project();
    expect(appliquer(dir, ['done', 'L1/t1'])).toEqual(['plan: L1/t1 terminé']);
  });

  it('une sous-tâche ajoutée à un lot existant est nommée elle-même', () => {
    const dir = project();
    expect(appliquer(dir, ['add', 'autre suite', '--parent', 'L1'])).toEqual(['plan: L1/t2 ajouté']);
  });

  it('le lot qui change d état est nommé, lui', () => {
    const dir = project();
    expect(appliquer(dir, ['done', 'L1/t1'], ['done', 'L1'])).toEqual(['plan: L1/t1 terminé', 'plan: L1 terminé']);
  });
});
