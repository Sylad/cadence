import { describe, expect, it } from 'vitest';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { advance, patchId, repoBranch } from '../src/orchestrate/integrate.js';
import { lotBranch, lotTreeDir, prepareTree } from '../src/orchestrate/worktree.js';
import { RunStore } from '../src/orchestrate/state.js';
import { git } from './orchestrate-harness.js';
import { gitRepo, tempDir } from './helpers.js';

// L279 — intégration d'un lot à la branche du dépôt : file et verrou (R10, R25), rebase (R6), patch-id (R9), avance (R8, R24).
function repoWith(files: Record<string, string>) {
  const repo = gitRepo();
  for (const [f, text] of Object.entries(files)) writeFileSync(join(repo, f), text);
  git(repo, 'add', '--', ...Object.keys(files));
  git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}
function tree(repo: string, lot = 'L1') {
  const store = new RunStore(tempDir(), 'w1');
  const t = { repo, dir: lotTreeDir(store.dir, 'p', lot), branch: lotBranch('w1', 'p', lot), base: 'main', lot: `p:${lot}` };
  expect(prepareTree(t).ok).toBe(true);
  return t;
}
const write = (dir: string, file: string, text: string, msg: string) => {
  writeFileSync(join(dir, file), text);
  git(dir, 'add', '--', file);
  git(dir, 'commit', '-q', '-m', msg);
};
const lines = (n: number, tag = 'l') => Array.from({ length: n }, (_, i) => `${tag}${i}`).join('\n') + '\n';

describe('R9 — patch-id stable', () => {
  it('R9 — diff différent : patch-id différent', () => {
    const repo = repoWith({ 'f.txt': lines(10) });
    const t = tree(repo);
    write(t.dir, 'f.txt', lines(10).replace('l5\n', 'l5 a\n'), 'feat(L1): a');
    const a = patchId(t.dir, 'main', 'HEAD');
    write(t.dir, 'f.txt', lines(10).replace('l5\n', 'l5 b\n'), 'feat(L1): b');
    expect(patchId(t.dir, 'main', 'HEAD')).not.toBe(a);
  });
});

describe('R8 / R24 — avance de la branche du dépôt', () => {
  it('R8 — arbre propre : branche avancée en fast-forward', () => {
    const repo = repoWith({ a: 'a\n' });
    const t = tree(repo);
    write(t.dir, 'x', 'x\n', 'feat(L1): x');
    advance(repo, t.branch);
    expect(git(repo, 'rev-parse', 'main')).toBe(git(t.dir, 'rev-parse', 'HEAD'));
    expect(existsSync(join(repo, 'x'))).toBe(true);
  });
  it('R24 — repoBranch : la branche courante, null en HEAD détaché', () => {
    const repo = repoWith({ a: 'a\n' });
    expect(repoBranch(repo)).toBe('main');
    git(repo, 'checkout', '-q', '--detach');
    expect(repoBranch(repo)).toBeNull();
  });
});
