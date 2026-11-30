import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { refDepartLot, retardSurBranche } from '../scripts/qualite.mjs';

import { cleanupTempDirs, gitRepo } from './helpers.js';

afterAll(cleanupTempDirs);

const QUALITE = join(process.cwd(), 'scripts/qualite.mjs');

function depot() {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (n: string) => { writeFileSync(join(dir, `f${n}.txt`), n); git('add', '--', `f${n}.txt`); git('commit', '-qm', `c${n}`); };
  commit('0');
  return { dir, git, commit };
}

describe('L645 bords — le refus d’un origin/<branche> en retard', () => {
  it('une branche à slash : origin/feature/x en retard de 2 commits est refusée avec son nom', () => {
    const { dir, git, commit } = depot();
    git('checkout', '-qb', 'feature/x');
    git('update-ref', 'refs/remotes/origin/feature/x', 'HEAD');
    commit('1'); commit('2');
    expect(retardSurBranche(dir, 'origin/feature/x')?.texte).toContain('origin/feature/x est en retard de 2 commits sur feature/x');
  });

  it('origin/main en avance sur main (main en retard) : pas de refus', () => {
    const { dir, git, commit } = depot();
    commit('1');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('reset', '-q', '--hard', 'HEAD~1');
    expect(retardSurBranche(dir, 'origin/main')).toBeNull();
    expect(refDepartLot(dir)).toBe('origin/main');
  });

  it('origin/main absent alors que main existe : pas de refus ni de « en retard de 0 »', () => {
    const { dir } = depot();
    expect(retardSurBranche(dir, 'origin/main')).toBeNull();
  });

  it('la ligne de commande refuse aussi en mode --ecrire, sans rien écrire', () => {
    const { dir, git, commit } = depot();
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    commit('1');
    const r = spawnSync('node', [QUALITE, '--ecrire', '--contre', 'origin/main'], { cwd: dir, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('origin/main est en retard de 1 commit sur main');
    expect(git('status', '--porcelain')).toBe('');
  });

  it('la ligne de commande avec --contre main (la porte) ne refuse pas pour retard', () => {
    const { dir, git, commit } = depot();
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    commit('1');
    const r = spawnSync('node', [QUALITE, '--contre', 'main'], { cwd: dir, encoding: 'utf8' });
    expect(r.stderr).not.toContain('en retard');
  });
});
