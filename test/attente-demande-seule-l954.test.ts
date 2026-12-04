import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { applyPending, deferPlanWrite, holdRepo } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';

// L954 (suite de la revue L910 du 29-11) : une attente qui n'écrit que le registre des demandes, commité, ne doit pas dire que le plan est modifié
// ni qu'il reste à commiter. Critère de la fiche : test d'une attente qui n'écrit qu'une demande.

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-30' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-30T08:00:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (dir: string, ...a: string[]) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' }).stdout.trim();
const DIR = '.cadence/demandes';

/** Un plan avec L1 et D-1 au registre, tout commité. */
function project(): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  raf(dir, 'add', 'Un lot');
  mkdirSync(join(dir, DIR), { recursive: true });
  writeFileSync(join(dir, DIR, 'D-1.json'), `${JSON.stringify({ id: 'D-1', texte: 'demande 1', date: '2026-11-10', etat: 'ouverte', preuve: null, precisions: [] }, null, 1)}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan et registre');
  return dir;
}

function attenteDUneDemande(dir: string): void {
  const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
  try {
    expect(raf(dir, 'demande', 'new', 'neuve').out).toMatch(/^Noté D-2 : neuve — mis en attente/);
  } finally {
    unhold();
  }
}

describe('L954 : une attente qui n écrit qu une demande ne dit pas le plan modifié', () => {
  it('plan propre : la demande est commitée, la ligne dit « chacune commitée » et rien « à commiter »', () => {
    const dir = project();
    attenteDUneDemande(dir);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/plan en attente : 1 écriture\(s\) appliquée\(s\) — chacune commitée$/m);
    expect(r.out).not.toMatch(/à commiter|plan est modifié/);
    expect(git(dir, 'status', '--porcelain', '-uall')).toBe('');
  });

  it('plan déjà modifié par le lead : la demande est commitée, la ligne ne prétend pas que l attente a modifié le plan', () => {
    const dir = project();
    expect(raf(dir, 'note', 'L1', 'du lead, non commitée').code).toBe(0);
    const plan = readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
    attenteDUneDemande(dir);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/registre des demandes commité \w+ : D-2/);
    expect(r.out).toMatch(/plan en attente : 1 écriture\(s\) appliquée\(s\) — chacune commitée$/m);
    expect(r.out).not.toMatch(/modifié, à commiter|plan est modifié/);
    // Le plan du lead reste tel qu'il l'a laissé, non commité.
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toBe(plan);
    expect(git(dir, 'status', '--porcelain', '-uall')).toBe('M .cadence/raf.yaml');
  });

  it('applyPending sans note de fin n affirme rien sur le plan', () => {
    const dir = project();
    deferPlanWrite(dir, { pid: 1, kind: 'porte', label: 'porte', branch: 'main', since: '2026-11-30T08:00:00Z' }, ['demande', 'new', 'x'], new Date());
    const out: string[] = [];
    expect(applyPending(dir, () => 0, (l) => out.push(l))).toBe(0);
    expect(out).toEqual(['plan en attente : 1 écriture(s) appliquée(s)']);
  });
});
