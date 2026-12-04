import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VagueSurDisque } from './vague-sur-disque.js';
import { tourRow, tourStaleBranchLines } from '../src/lead/lead.js';
import { gitRepo, tempDir } from './helpers.js';

// Sonde L676 : la forme réelle des données (branche git de cadence réelle, lue par le tour), pas une fixture bâtie pour le code.
const H = 3600_000;
const git = (dir: string, ...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();

function repoWithBranch(opts: { lot?: string; createdMsAgo: number; commits: number; parent?: string }): string {
  const dir = gitRepo(opts.parent);
  mkdirSync(join(dir, '.cadence'));
  writeFileSync(join(dir, '.cadence/raf.yaml'), 'version: 1\nproject: demo\nprefix: L\nlots:\n  - id: L1\n    title: "T"\n    status: todo\n    estimate: 1\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'init');
  const b = 'cadence/2026-11-01-0800/demo--L1';
  git(dir, 'branch', b);
  git(dir, 'config', '--local', `branch.${b}.cadence-base`, 'main');
  if (opts.lot) git(dir, 'config', '--local', `branch.${b}.cadence-lot`, opts.lot);
  git(dir, 'config', '--local', `branch.${b}.cadence-created`, String(Date.now() - opts.createdMsAgo));
  git(dir, 'checkout', '-q', b);
  for (let i = 0; i < opts.commits; i++) {
    writeFileSync(join(dir, `f${i}.txt`), String(i));
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', `c${i}`);
  }
  git(dir, 'checkout', '-q', 'main');
  return dir;
}

describe('lead tour — branche vieille, données réelles (L676)', () => {
  it('R2 — une vraie branche de lot de 3 j avec 2 commits : le tour lit ses worktrees et marque ⚠ avec les gestes qui marchent (L855 : plus de cadence orchestrate)', () => {
    const dir = repoWithBranch({ lot: 'demo:L1', createdMsAgo: 72 * H, commits: 2 });
    const lines = tourStaleBranchLines([tourRow(dir, '2026-11-07')], Date.now());
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('2 commit(s) non intégré(s)');
    expect(lines[0]).toContain('reprendre ses commits : git cherry-pick main..cadence/2026-11-01-0800/demo--L1 · ou relancer le lot : cadence run "<demande>" --lot L1 · puis la retirer : git branch -D cadence/2026-11-01-0800/demo--L1');
    expect(lines[0]).not.toContain('orchestrate');
    // le geste proposé marche : la branche se reprend par cherry-pick sur main
    git(dir, 'cherry-pick', 'main..cadence/2026-11-01-0800/demo--L1');
    expect(git(dir, 'log', '--format=%s', '-2')).toBe('c1\nc0');
  });
  it('R2 — une vraie branche de 3 j sans commit non intégré : aucun ⚠', () => {
    const dir = repoWithBranch({ lot: 'demo:L1', createdMsAgo: 72 * H, commits: 0 });
    expect(tourStaleBranchLines([tourRow(dir, '2026-11-07')], Date.now())).toEqual([]);
  });
  it('R2 — une vraie branche de 47 h avec commits : aucun ⚠', () => {
    const dir = repoWithBranch({ lot: 'demo:L1', createdMsAgo: 47 * H, commits: 1 });
    expect(tourStaleBranchLines([tourRow(dir, '2026-11-07')], Date.now())).toEqual([]);
  });
  it('L854 — un état de vague qui rend le lot à l\'intégration (dans le dépôt ou le dossier parent) ne fait plus proposer --integrate', () => {
    const parent = tempDir();
    const dir = repoWithBranch({ lot: 'demo:L1', createdMsAgo: 72 * H, commits: 1, parent });
    for (const launch of [dir, parent]) new VagueSurDisque(launch, '2026-11-01-0800').writeLot({ project: 'demo', lot: 'L1', repo: dir, status: 'handed-back', next: 'integrate' } as never);
    const row = tourRow(dir, '2026-11-07');
    expect(row.branchGestures?.['cadence/2026-11-01-0800/demo--L1']).toEqual({ stale: null });
    const [line] = tourStaleBranchLines([row], Date.now());
    expect(line).not.toContain('--integrate');
    expect(line).toContain('ou relancer le lot : cadence run "<demande>" --lot L1');
    expect(line).not.toContain('orchestrate');
  });
  it('R2 — une vraie branche à 3 j en conflit avec main : la ligne dit la péremption à côté du cherry-pick (L855)', () => {
    const dir = repoWithBranch({ lot: 'demo:L1', createdMsAgo: 72 * H, commits: 1 });
    writeFileSync(join(dir, 'f0.txt'), 'main');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'main avance sur le même fichier');
    const [line] = tourStaleBranchLines([tourRow(dir, '2026-11-07')], Date.now());
    expect(line).toContain('reprendre ses commits : git cherry-pick main..cadence/2026-11-01-0800/demo--L1 (main a 1 commit(s) d\'avance et 1 conflit(s) (f0.txt) : branche périmée : conflits à résoudre à la main)');
    expect(line).not.toContain('orchestrate');
  });
  it('R2 — une vraie branche sans cadence-lot dans la config git : la ligne dit que le lot est inconnu, sans geste', () => {
    const dir = repoWithBranch({ createdMsAgo: 72 * H, commits: 1 });
    const [line] = tourStaleBranchLines([tourRow(dir, '2026-11-07')], Date.now());
    expect(line).toContain('lot non identifié');
    expect(line).not.toContain('reprendre');
    expect(line).not.toContain('orchestrate');
  });
});
