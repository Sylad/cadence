import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { holdRepo, readPending } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';

// L962 (suites de la revue de L894) : appliquer l'attente ne dit plus « plan non commité … à commiter » d'une écriture qu'elle commite aussitôt,
// et le commit d'un `raf add --parent L2` nomme la sous-tâche créée (« plan: L2/t1 ajouté ») et non le lot.

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-29T15:00:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');
const subjects = (dir: string, since: string) => git(dir, 'log', '--reverse', '--format=%s', `${since}..HEAD`).split('\n').filter(Boolean);
const planDirt = (dir: string) => git(dir, 'status', '--porcelain', '-uall', '--', '.cadence/raf.yaml', '.cadence/archive');

/** L1 doing avec un commit de travail, L2 todo ; tout commité. */
function project(): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  for (const t of ['Lot du run', 'Autre lot']) raf(dir, 'add', t);
  raf(dir, 'start', 'L1');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): travail');
  return dir;
}

/** Met `writes` en attente sous une porte, puis l'applique ; rend la sortie de l'application et le HEAD d'avant. */
function applied(dir: string, writes: string[][]) {
  const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
  try {
    for (const argv of writes) {
      const r = raf(dir, ...argv);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(/mis en attente/);
    }
  } finally {
    unhold();
  }
  const avant = head(dir);
  const r = raf(dir, 'attente', 'appliquer');
  expect(r.code, r.err).toBe(0);
  return { r, avant };
}

describe('L962 : appliquer l attente', () => {
  it('review puis done : seulement « plan commité <sha> », jamais « plan non commité … à commiter » avant', () => {
    const dir = project();
    const { r, avant } = applied(dir, [['review', 'L1', 'conforme'], ['done', 'L1']]);
    expect(subjects(dir, avant)).toEqual(['plan: L1 revue de code enregistrée', 'plan: L1 terminé']);
    expect(r.out).not.toMatch(/plan non commité/);
    expect(r.out).not.toMatch(/à commiter/);
    expect(r.out.match(/^plan commité \w+ : plan: /gm)).toHaveLength(2);
    expect(planDirt(dir)).toBe('');
  });

  it('hors attente, raf done dit toujours la commande de commit du plan', () => {
    const dir = project();
    const r = raf(dir, 'done', 'L1');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/plan non commité : raf ne commite jamais/);
  });

  it('add --parent L2 : le commit nomme la sous-tâche créée, L2/t1, et non le lot', () => {
    const dir = project();
    const { avant } = applied(dir, [['add', 'Sous-tâche du lot', '--parent', 'L2']]);
    expect(Plan.load(join(dir, '.cadence/raf.yaml')).lot('L2').tasks.map((t) => t.id)).toEqual(['t1']);
    expect(subjects(dir, avant)).toEqual(['plan: L2/t1 ajouté']);
    expect(planDirt(dir)).toBe('');
    expect(readPending(dir)).toEqual([]);
  });

  it('une deuxième sous-tâche : L2/t2 ajouté', () => {
    const dir = project();
    const { avant } = applied(dir, [['add', 'Première', '--parent', 'L2'], ['add', 'Seconde', '--parent', 'L2']]);
    expect(subjects(dir, avant)).toEqual(['plan: L2/t1 ajouté', 'plan: L2/t2 ajouté']);
  });
});
