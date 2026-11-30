import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { run } from '../src/cli.js';
import { REPO_LOCK } from '../src/orchestrate/lock.js';
import { sharedStateDir } from '../src/state.js';
import { commit, gitRepo, tempDir } from './helpers.js';

async function cli(dir: string, env: Record<string, string>, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-10-04', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-04T10:00:00') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

function project() {
  const dir = gitRepo();
  return cli(dir, {}, 'init', '--no-hook').then(async () => {
    await cli(dir, {}, 'add', 'Un lot');
    await cli(dir, {}, 'start', 'L1');
    writeFileSync(join(dir, 'cadence.yaml'), 'deliver:\n  ci: none\n  deploy: echo ok\n  verify:\n    - command: "true"\n');
    execFileSync('git', ['add', '.'], { cwd: dir });
    commit(dir, 'chore: plan');
    return dir;
  });
}

describe('garde-fous sous CADENCE_ORCHESTRATED', () => {
  it('raf done, raf ux et raf review refusent (code 2), le plan reste intact', async () => {
    const dir = await project();
    const env = { CADENCE_ORCHESTRATED: '2026-10-04-1412' };
    for (const argv of [['done', 'L1'], ['ux', 'L1', 'ok'], ['review', 'L1', 'ok'], ['review', 'enable']]) {
      const r = await cli(dir, env, ...argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.err).toContain('refusé pendant une vague orchestrée');
    }
    expect((await cli(dir, {}, 'list', '--status', 'doing')).out).toContain('L1');
    // le reste de raf (lecture, note, commits) n'est pas concerné
    expect((await cli(dir, env, 'now')).code).toBe(0);
    expect((await cli(dir, env, 'note', 'L1', 'une note')).code).toBe(0);
  });

  it('cadence deliver refuse, même en simulation', async () => {
    const dir = await project();
    const r = await cli(dir, { CADENCE_ORCHESTRATED: 'w1' }, 'deliver', '--dry-run');
    expect(r.code).toBe(2);
    expect(r.err).toContain('refusé pendant une vague orchestrée');
  });

  // L853 (retrait des vagues R4) : seule une tâche locale du lead (`local:<lot>`, L519) pose encore le verrou du dépôt ; les cas « verrou vivant :
  // seule la file de CE dépôt refuse » (L127, lots d'une vague vivante) partent avec la garde de vague. Le bord du worktree lié reste, avec une tâche locale.
  it('cadence deliver refuse un dépôt tenu par une tâche locale, et le reprend une fois libéré', async () => {
    const dir = await project();
    const lock = join(sharedStateDir(dir), REPO_LOCK);
    mkdirSync(sharedStateDir(dir), { recursive: true });
    writeFileSync(lock, JSON.stringify({ pid: process.pid, wave: 'local:L9', started: 'x' }));
    const r = await cli(dir, {}, 'deliver', '--dry-run');
    expect(r.code).toBe(2);
    expect(r.err).toContain('deliver : ');
    expect(r.err).toContain('une tâche locale du lead y est en cours (L9');
    writeFileSync(lock, JSON.stringify({ pid: 99_999_999, wave: 'local:L9', started: 'x' })); // porteur mort, sans échéance déclarée : le verrou est tombé
    const after = await cli(dir, {}, 'deliver', '--dry-run');
    expect(after.err).not.toContain('tâche locale');
  });

  it('refuse aussi depuis un worktree lié du dépôt tenu par une tâche locale', async () => {
    const dir = await project();
    mkdirSync(sharedStateDir(dir), { recursive: true });
    writeFileSync(join(sharedStateDir(dir), REPO_LOCK), JSON.stringify({ pid: process.pid, wave: 'local:L9', started: 'x' }));
    const wt = join(tempDir(), 'wt');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'autre', wt], { cwd: dir });
    const r = await cli(wt, {}, 'deliver', '--dry-run');
    expect(r.code).toBe(2);
    expect(r.err).toContain('une tâche locale du lead y est en cours (L9');
  });

  it('L853 — un reste de verrou de vague (porteur vivant, nom qui n\'est pas local:) ne refuse plus deliver', async () => {
    const dir = await project();
    mkdirSync(sharedStateDir(dir), { recursive: true });
    writeFileSync(join(sharedStateDir(dir), REPO_LOCK), JSON.stringify({ pid: process.pid, wave: 'w9', started: 'x' }));
    const r = await cli(dir, {}, 'deliver', '--dry-run');
    expect(r.err).not.toMatch(/orchestration en cours|verrou du dépôt/);
  });
});
