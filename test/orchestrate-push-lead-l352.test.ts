import { describe, expect, it } from 'vitest';
import { join } from 'node:path';

import { remoteAdvances, snapshot, type Snapshot } from '../src/orchestrate/guard.js';
import { commit, gitRepo, tempDir } from './helpers.js';
import { git } from './orchestrate-harness.js';

describe('remoteAdvances (L352)', () => {
  const snap = (remote: string | null): Snapshot => ({ head: null, tracked: [], untracked: [], upstream: null, upstreamRef: null, branch: null, reflog: 0, remote, guard: false });
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);

  it('une branche qui avance, une branche créée : listées', () => {
    expect(remoteAdvances(snap(`${a}\trefs/heads/main`), snap(`${b}\trefs/heads/main\n${b}\trefs/heads/x`))).toEqual([
      { ref: 'refs/heads/main', from: a, to: b },
      { ref: 'refs/heads/x', from: null, to: b },
    ]);
  });

  it('une branche supprimée ou un distant illisible : null', () => {
    expect(remoteAdvances(snap(`${a}\trefs/heads/main\n${a}\trefs/heads/x`), snap(`${a}\trefs/heads/main`))).toBeNull();
    expect(remoteAdvances(snap(null), snap(`${a}\trefs/heads/main`))).toBeNull();
  });

  it('rien n\'a bougé sur le distant : null', () => {
    expect(remoteAdvances(snap(`${a}\trefs/heads/main`), snap(`${a}\trefs/heads/main`))).toBeNull();
  });
});

describe('snapshot réel', () => {
  it('remoteAdvances lit un vrai ls-remote', async () => {
    const dir = gitRepo();
    commit(dir, 'chore: init');
    git(dir, 'branch', '-M', 'main');
    const bare = join(tempDir(), 'o.git');
    git(dir, 'init', '-q', '--bare', '-b', 'main', bare);
    git(dir, 'remote', 'add', 'origin', bare);
    git(dir, 'push', '-q', '-u', 'origin', 'main');
    const before = await snapshot(dir);
    commit(dir, 'feat(L1): x');
    git(dir, 'push', '-q');
    const adv = remoteAdvances(before, await snapshot(dir));
    expect(adv).toHaveLength(1);
    expect(adv![0]).toMatchObject({ ref: 'refs/heads/main', to: git(dir, 'rev-parse', 'HEAD') });
  });
});
