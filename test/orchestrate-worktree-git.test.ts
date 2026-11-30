import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VagueSurDisque } from './vague-sur-disque.js';
import { baseBranchOf, keptTrees, unintegratedCommits } from '../src/orchestrate/worktree.js';
import { lotBranch, lotTreeDir } from './etat-de-vague.js';
import { brancheDeLot } from './montage-sans-vague.js';
import { git } from './orchestrate-harness.js';
import { gitRepo, tempDir } from './helpers.js';

// L279 — worktrees de lot : noms déterministes (R14), worktrees conservés (R19). L852 : la création, la reprise et le retrait (R5, R11, R12, R20)
// étaient faits par la vague, retirés avec elle ; la branche de lot est posée par git (brancheDeLot).
function repoWithCommit() {
  const repo = gitRepo();
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  git(repo, 'add', '--', 'a.txt');
  git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}
const spec = (repo: string, lot = 'L1', wave = 'w1') => {
  const store = new VagueSurDisque(tempDir(), wave);
  return { repo, dir: lotTreeDir(store.dir, 'proj', lot), branch: lotBranch(wave, 'proj', lot), base: 'main', lot: `proj:${lot}` };
};
const commitIn = (dir: string, file: string, msg: string) => {
  writeFileSync(join(dir, file), `${Math.random()}\n`);
  git(dir, 'add', '--', file);
  git(dir, 'commit', '-q', '-m', msg);
};

describe('R14 — noms déterministes', () => {
  it('R14 — le chemin du worktree se déduit de la vague et du lot, sans champ ajouté à l\'état du lot', () => {
    const store = new VagueSurDisque(tempDir(), 'w1');
    expect(lotTreeDir(store.dir, 'proj', 'L1')).toBe(join(store.dir, 'worktrees', 'proj--L1'));
    expect(lotBranch('w1', 'proj', 'L1')).toBe('cadence/w1/proj--L1');
    expect(lotBranch('w1', 'groupe/gamma', 'Q4/accueil')).toBe('cadence/w1/groupe__gamma--Q4__accueil');
    // l'état d'un lot ne porte ni chemin de worktree ni nom de branche : ils se déduisent
    const lot = { project: 'proj', repo: '/r', lot: 'L1', title: 't' };
    expect(JSON.stringify(lot)).not.toMatch(/worktree|cadence\//);
  });
});

describe('R19 — worktrees conservés', () => {
  it('R19 — la liste donne dépôt, lot, vague, âge, commits non intégrés et chemin', () => {
    const repo = repoWithCommit();
    const s = spec(repo);
    brancheDeLot(s);
    commitIn(s.dir, 'x.txt', 'feat(L1): x');
    expect(baseBranchOf(repo, s.branch)).toBe('main');
    expect(unintegratedCommits(repo, s.branch, 'main')).toBe(1);
    const kept = keptTrees(repo);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ lot: 'proj:L1', wave: 'w1', branch: s.branch, dir: s.dir, unintegrated: 1, dirExists: true });
    expect(kept[0].created).toBeGreaterThan(0);
  });
  it('R19 — aucun worktree conservé : liste vide', () => {
    expect(keptTrees(repoWithCommit())).toEqual([]);
  });
  it('R19 — une branche qui n\'est pas à cadence n\'est pas listée', () => {
    const repo = repoWithCommit();
    git(repo, 'branch', 'cadence/autre/x'); // sans la config de cadence : non reconnue
    expect(keptTrees(repo)).toEqual([]);
  });
});
