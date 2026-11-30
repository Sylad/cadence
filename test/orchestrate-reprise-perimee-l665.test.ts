import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { branchStaleness } from '../src/orchestrate/worktree.js';
import { lotBranch, lotTreeDir } from './etat-de-vague.js';
import { commitFile, git } from './orchestrate-harness.js';
import { setup } from './orchestrate-worktree-harness.js';
import { brancheDeLot } from './montage-sans-vague.js';
import { tempDir } from './helpers.js';

// L665 — reprise d'une branche périmée : refus au lancement, âge et conflits dans la ligne « branche reprise ».
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

/** Une branche de lot d'une vague passée, avec un commit qui écrit `file` (contenu `body`). */
function oldBranch(repo: string, file = 'w1-L1.txt', body = 'travail\n'): { branch: string; dir: string } {
  const dir = lotTreeDir(join(repo, '..', '.cadence-w1'), 'a', 'L1');
  const branch = lotBranch('w1', 'a', 'L1');
  brancheDeLot({ repo, dir, branch, base: 'main', lot: 'a:L1' });
  writeFileSync(join(dir, file), body);
  git(dir, 'add', '--', file);
  git(dir, 'commit', '-q', '-m', 'feat(L1): travail', '--', file);
  return { branch, dir };
}

/** `n` commits de plus sur main, chacun sur un fichier à part. */
function advanceMain(repo: string, n: number): void {
  for (let i = 0; i < n; i++) commitFile(repo, `main-${i}.txt`, `chore: main ${i}`);
}

describe('R1 — l\'âge de la branche : les commits de main qu\'elle n\'a pas', () => {
  it('R1 — branchStaleness compte les commits de main absents de la branche, sans conflit quand les fichiers diffèrent', () => {
    const { repo } = setup();
    const old = oldBranch(repo);
    advanceMain(repo, 3);
    expect(branchStaleness(repo, old.branch, 'main')).toEqual({ behind: 3, conflicts: [] });
  });
  it('R1 — branche à jour sur main : 0 commit de retard, 0 conflit', () => {
    const { repo } = setup();
    const old = oldBranch(repo);
    expect(branchStaleness(repo, old.branch, 'main')).toEqual({ behind: 0, conflicts: [] });
  });
});
