import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { branchStaleness, lotBranch, lotTreeDir, prepareTree, blockingRefusal } from '../src/orchestrate/worktree.js';
import { git } from './orchestrate-harness.js';
import { setup } from './orchestrate-worktree-harness.js';
import { tempDir } from './helpers.js';

// L665 — bords de la reprise périmée : plusieurs conflits, noms de fichiers inhabituels, conflit modify/delete, --dry-run.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

function oldBranch(repo: string, files: Record<string, string>): { branch: string; dir: string } {
  const dir = lotTreeDir(join(repo, '..', '.cadence-w1'), 'a', 'L1');
  const branch = lotBranch('w1', 'a', 'L1');
  const made = prepareTree({ repo, dir, branch, base: 'main', lot: 'a:L1' });
  if (!made.ok) throw new Error(made.cause);
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), body);
    git(dir, 'add', '--', f);
  }
  git(dir, 'commit', '-q', '-m', 'feat(L1): travail');
  return { branch, dir };
}
function mainWrites(repo: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(join(repo, f, '..'), { recursive: true });
    writeFileSync(join(repo, f), body);
    git(repo, 'add', '--', f);
  }
  git(repo, 'commit', '-q', '-m', 'feat: main');
}

describe('R3 — les conflits au bord', () => {
  it('R3 — plusieurs fichiers en conflit : tous nommés, sans doublon', () => {
    const { repo } = setup();
    const old = oldBranch(repo, { 'a.txt': 'lot\n', 'dir/b.txt': 'lot\n' });
    mainWrites(repo, { 'a.txt': 'main\n', 'dir/b.txt': 'main\n' });
    const got = branchStaleness(repo, old.branch, 'main');
    expect(got.behind).toBe(1);
    expect([...got.conflicts].sort()).toEqual(['a.txt', 'dir/b.txt']);
  });
  it('R3 — nom de fichier avec espace en conflit : le nom est rendu tel quel', () => {
    const { repo } = setup();
    const old = oldBranch(repo, { 'mon fichier.txt': 'lot\n' });
    mainWrites(repo, { 'mon fichier.txt': 'main\n' });
    expect(branchStaleness(repo, old.branch, 'main').conflicts).toEqual(['mon fichier.txt']);
  });
  it('R3 — nom de fichier accentué en conflit : le nom n\'est pas échappé en octal', () => {
    const { repo } = setup();
    const old = oldBranch(repo, { 'été.txt': 'lot\n' });
    mainWrites(repo, { 'été.txt': 'main\n' });
    expect(branchStaleness(repo, old.branch, 'main').conflicts).toEqual(['été.txt']);
  });
  it('R3 — fichier accentué du plan touché par la branche : le refus le nomme tel quel', () => {
    const { repo } = setup();
    const old = oldBranch(repo, { 'plan-é.md': 'lot\n' });
    const found = { branch: old.branch, dir: null } as Parameters<typeof blockingRefusal>[1];
    expect(blockingRefusal(repo, found, 'main', new Set(['plan-é.md']))).toBe('un de ses commits modifie le plan (plan-é.md)');
  });
  it('R3 — branche inconnue : ni retard ni conflit, sans lever', () => {
    const { repo } = setup();
    expect(branchStaleness(repo, 'cadence/absente/a--L9', 'main')).toEqual({ behind: 0, conflicts: [] });
  });
  it('R3 — branche déjà fusionnée dans main : 0 retard, 0 conflit', () => {
    const { repo } = setup();
    const old = oldBranch(repo, { 'x.txt': 'lot\n' });
    git(repo, 'merge', '-q', '--no-edit', old.branch);
    expect(branchStaleness(repo, old.branch, 'main')).toEqual({ behind: 0, conflicts: [] });
  });
});
