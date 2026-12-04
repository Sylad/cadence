import { describe, expect, it } from 'vitest';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { readHookConfig } from '../src/hook/hook-config.js';
import { messageFromArgv } from '../src/hook/hook.js';
import { gitRepo, tempDir } from './helpers.js';

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, {
    cwd: dir,
    env: { RAF_TODAY: '2026-09-28' },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => new Date('2026-09-28T09:30:00'),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const git = (dir: string, ...args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });

/** L'environnement d'un commit : un `raf` réel (paquet jetable) en tête du PATH. */
function rafEnv(): NodeJS.ProcessEnv {
  const bin = tempDir();
  const shim = join(bin, 'raf');
  writeFileSync(shim, `#!/bin/sh\nexec node "${join(process.env.CADENCE_TEST_PACKAGE!, 'bin/raf.js')}" "$@"\n`);
  chmodSync(shim, 0o755);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}`, RAF_TODAY: '2026-09-28' };
}

/** Un dépôt avec le plan commité, le hook installé et un `raf` réel (paquet jetable) en tête du PATH. */
function project(autostart?: string): { dir: string; env: NodeJS.ProcessEnv } {
  const dir = gitRepo();
  raf(dir, 'init', '--no-hook');
  raf(dir, 'add', 'A');
  raf(dir, 'add', 'B');
  raf(dir, 'start', 'L2');
  if (autostart) writeFileSync(join(dir, 'cadence.yaml'), `hook:\n  autostart: ${autostart}\n`);
  raf(dir, 'hook', 'install');
  const env = rafEnv();
  spawnSync('git', ['add', '-A'], { cwd: dir, env });
  // Le hook est déjà là : le premier commit ne cite pas de lot et ne porte que le plan.
  expect(spawnSync('git', ['commit', '-qm', 'chore: plan'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
  return { dir, env };
}

function work(dir: string, env: NodeJS.ProcessEnv, message: string, extra: string[] = []) {
  writeFileSync(join(dir, 'src.txt'), `${Math.random()}`);
  git(dir, 'add', 'src.txt');
  return spawnSync('git', ['commit', '-q', '-m', message, ...extra], { cwd: dir, env, encoding: 'utf8' });
}

const planText = (dir: string) => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
const count = (dir: string) => Number(git(dir, 'rev-list', '--count', 'HEAD').stdout.trim());

describe('(L104) hook.autostart dans cadence.yaml', () => {
  it('readHookConfig : warn, refuse, start ; le reste est refusé', () => {
    const dir = tempDir();
    const file = join(dir, 'cadence.yaml');
    expect(readHookConfig(file)).toEqual({});
    writeFileSync(file, 'hook:\n  autostart: refuse\n');
    expect(readHookConfig(file)).toEqual({ autostart: 'refuse' });
    writeFileSync(file, 'hook:\n  autostart: start\n');
    expect(readHookConfig(file)).toEqual({ autostart: 'start' });
    writeFileSync(file, 'hook:\n  autostart: warn\n');
    expect(readHookConfig(file)).toEqual({ autostart: 'warn' });
    writeFileSync(file, 'hook:\n  autostart: oui\n');
    expect(() => readHookConfig(file)).toThrow(/hook\.autostart.*warn.*refuse.*start/);
    writeFileSync(file, 'hook:\n  autre: 1\n');
    expect(() => readHookConfig(file)).toThrow(/hook\.autre inconnu/);
  });

  it('messageFromArgv lit -m, -am, --message, plusieurs -m et -F', () => {
    const f = join(tempDir(), 'msg.txt');
    writeFileSync(f, 'feat(L3): depuis un fichier\n');
    expect(messageFromArgv(['git', 'commit', '-m', 'feat(L1): a'])).toBe('feat(L1): a');
    expect(messageFromArgv(['git', 'commit', '-am', 'feat(L1): b'])).toBe('feat(L1): b');
    expect(messageFromArgv(['git', 'commit', '--message=feat(L1): c'])).toBe('feat(L1): c');
    expect(messageFromArgv(['git', 'commit', '--message', 'feat(L1): d', '-m', 'corps'])).toBe('feat(L1): d\n\ncorps');
    expect(messageFromArgv(['git', 'commit', '-mfeat(L1): e'])).toBe('feat(L1): e');
    expect(messageFromArgv(['git', 'commit', '-F', f])).toBe('feat(L3): depuis un fichier\n');
    expect(messageFromArgv(['git', 'commit', '--amend'])).toBeNull();
    expect(messageFromArgv(['git', 'status'])).toBeNull();
  });

  it('raf hook install pose aussi le bloc pre-commit, sans doublon', () => {
    const dir = gitRepo();
    raf(dir, 'hook', 'install');
    const pre = join(dir, '.git/hooks/pre-commit');
    expect(readFileSync(pre, 'utf8')).toContain('raf hook pre-commit');
    expect(raf(dir, 'hook', 'install').out).toContain('déjà présent');
    expect(readFileSync(pre, 'utf8').match(/>>> raf/g)).toHaveLength(1);
  });

  it('par défaut : l\'avertissement actuel, le commit passe et le lot reste todo', () => {
    const { dir, env } = project();
    const r = work(dir, env, 'feat(L1): a');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('L1 est encore todo');
    expect(planText(dir)).not.toMatch(/id: L1[\s\S]*?status: doing[\s\S]*?id: L2/);
    const warn = project('warn');
    expect(work(warn.dir, warn.env, 'feat(L1): a').status).toBe(0);
  });

  it('refuse : le commit sur un lot todo échoue bruyamment avec « raf start <id> », rien n\'est commité', () => {
    const { dir, env } = project('refuse');
    const before = count(dir);
    const r = work(dir, env, 'feat(L1): a');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('L1 est encore todo');
    expect(r.stderr).toContain('raf start L1');
    expect(count(dir)).toBe(before);
    expect(raf(dir, 'show', 'L1').out).toContain('todo');
  });

  it('refuse : lot en cours, commit sans lot, commit du plan seul et --no-verify passent', () => {
    const { dir, env } = project('refuse');
    expect(work(dir, env, 'feat(L2): b').status).toBe(0);
    expect(work(dir, env, 'wip').status).toBe(0);
    expect(work(dir, env, 'feat(L1): c', ['--no-verify']).status).toBe(0);
    raf(dir, 'add', 'C');
    git(dir, 'add', '.cadence/raf.yaml');
    expect(spawnSync('git', ['commit', '-qm', 'chore(L3): plan'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
  });

  it('start : le hook fait raf start, le plan part dans le MÊME commit, sans amend ni plan sale', () => {
    const { dir, env } = project('start');
    const before = count(dir);
    const r = work(dir, env, 'feat(L1): a');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('raf start L1');
    expect(count(dir)).toBe(before + 1);
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').stdout.split('\n').filter(Boolean).sort()).toEqual(['.cadence/raf.yaml', 'src.txt']);
    expect(git(dir, 'status', '--porcelain').stdout).toBe('');
    expect(raf(dir, 'show', 'L1').out).toContain('doing');
    expect(git(dir, 'reflog', '-1', '--format=%gs').stdout).toContain('commit');
  });

  it('start (L346) : avec plan.onWrite, le fichier produit part dans le même commit que le plan', () => {
    const { dir, env } = project('start');
    writeFileSync(join(dir, 'cadence.yaml'), "hook:\n  autostart: start\nplan:\n  onWrite: { command: 'wc -l < .cadence/raf.yaml > plan.json', files: [plan.json] }\n");
    git(dir, 'add', 'cadence.yaml');
    expect(spawnSync('git', ['commit', '-qm', 'chore: onWrite'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
    const r = work(dir, env, 'feat(L1): a');
    expect(r.status).toBe(0);
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').stdout.split('\n').filter(Boolean).sort()).toEqual(['.cadence/raf.yaml', 'plan.json', 'src.txt']);
    expect(git(dir, 'status', '--porcelain').stdout).toBe('');
  });

  it('start (L346) : plan.onWrite en échec — le refus est dit, le lot reste todo, le commit part sans le plan et sans message de démarrage', () => {
    const { dir, env } = project('start');
    writeFileSync(join(dir, 'cadence.yaml'), "hook:\n  autostart: start\nplan:\n  onWrite: { command: 'echo nope >&2; exit 5', files: [] }\n");
    git(dir, 'add', 'cadence.yaml');
    expect(spawnSync('git', ['commit', '-qm', 'chore: onWrite'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
    const plan = planText(dir);
    const r = work(dir, env, 'feat(L1): a');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('plan.onWrite en échec');
    expect(r.stderr).not.toContain('fait par le hook');
    expect(planText(dir)).toBe(plan);
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').stdout.split('\n').filter(Boolean)).toEqual(['src.txt']);
    expect(raf(dir, 'show', 'L1').out).toContain('todo');
  });

  it('start : un lot déjà en cours, un commit sans lot ou du plan seul ne touchent pas au plan', () => {
    const { dir, env } = project('start');
    const plan = planText(dir);
    expect(work(dir, env, 'feat(L2): b').status).toBe(0);
    expect(work(dir, env, 'wip').status).toBe(0);
    expect(planText(dir)).toBe(plan);
    expect(git(dir, 'status', '--porcelain').stdout).toBe('');
  });

  it('start : sans message lisible (éditeur), rien n\'est démarré et le commit passe', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook');
    raf(dir, 'add', 'A');
    writeFileSync(join(dir, 'cadence.yaml'), 'hook:\n  autostart: start\n');
    const r = raf(dir, 'hook', 'pre-commit');
    expect(r.code).toBe(0);
    expect(raf(dir, 'show', 'L1').out).toContain('todo');
  });

  it('raf absent du PATH : le commit passe, dans les trois modes (le hook ne bloque jamais sans raf)', () => {
    for (const mode of [undefined, 'refuse', 'start']) {
      const { dir, env } = project(mode);
      const bare = { ...env, PATH: '/usr/bin:/bin' };
      expect(spawnSync('sh', ['-c', 'command -v raf'], { env: bare }).status).not.toBe(0);
      writeFileSync(join(dir, 'src.txt'), 'x');
      git(dir, 'add', 'src.txt');
      const before = count(dir);
      const r = spawnSync('git', ['commit', '-qm', 'feat(L1): a'], { cwd: dir, env: bare, encoding: 'utf8' });
      expect(r.status).toBe(0);
      expect(count(dir)).toBe(before + 1);
    }
  });

  it('start : un commit partiel (chemins en argument) laisse l\'index réel et le plan propres', () => {
    const { dir, env } = project('start');
    writeFileSync(join(dir, 'a.txt'), 'a');
    git(dir, 'add', 'a.txt');
    const r = spawnSync('git', ['commit', '-qm', 'feat(L1): a', 'a.txt'], { cwd: dir, env, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(git(dir, 'status', '--porcelain').stdout).toBe('');
    expect(git(dir, 'show', 'HEAD:.cadence/raf.yaml').stdout).toBe(planText(dir));
    // Le commit suivant ne remet pas le lot à todo.
    writeFileSync(join(dir, 'b.txt'), 'b');
    git(dir, 'add', 'b.txt');
    expect(spawnSync('git', ['commit', '-qm', 'feat(L2): b'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').stdout.trim()).toBe('b.txt');
    expect(raf(dir, 'show', 'L1').out).toContain('doing');
  });

  it('start : un plan déjà modifié (non stagé) n\'est pas démarré : message, avertissement, plan intact', () => {
    const { dir, env } = project('start');
    raf(dir, 'add', 'C');
    const modified = planText(dir);
    const r = work(dir, env, 'feat(L1): a');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('plan modifié non commité : démarrage automatique sauté');
    expect(r.stderr).toContain('raf start L1');
    expect(r.stderr).toContain('L1 est encore todo');
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').stdout.trim()).toBe('src.txt');
    // Le plan modifié reste tel quel, non stagé, et L1 n'est pas passé à doing.
    expect(planText(dir)).toBe(modified);
    expect(raf(dir, 'show', 'L1').out).toContain('todo');
    expect(git(dir, 'diff', '--cached', '--name-only').stdout).toBe('');
  });

  it('start : un plan modifié et stagé n\'est pas démarré non plus', () => {
    const { dir, env } = project('start');
    raf(dir, 'add', 'C');
    git(dir, 'add', '.cadence/raf.yaml');
    const r = work(dir, env, 'feat(L1): a');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('démarrage automatique sauté');
    expect(raf(dir, 'show', 'L1').out).toContain('todo');
  });

  it('start : plan stagé puis arbre restauré depuis HEAD — démarrage sauté, l\'index garde le plan stagé', () => {
    const { dir, env } = project('start');
    raf(dir, 'add', 'C');
    git(dir, 'add', '.cadence/raf.yaml');
    const staged = git(dir, 'show', ':.cadence/raf.yaml').stdout;
    // L'arbre de travail revient à HEAD, l'index garde la version stagée.
    git(dir, 'restore', '--source=HEAD', '--worktree', '.cadence/raf.yaml');
    expect(git(dir, 'status', '--porcelain').stdout.trim()).toBe('MM .cadence/raf.yaml');
    const r = work(dir, env, 'feat(L1): a');
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('plan modifié non commité : démarrage automatique sauté');
    expect(r.stderr).toContain('L1 est encore todo');
    // Le plan stagé est parti tel quel dans le commit, sans passage de L1 à doing.
    expect(git(dir, 'show', 'HEAD:.cadence/raf.yaml').stdout).toBe(staged);
    expect(git(dir, 'show', 'HEAD:.cadence/raf.yaml').stdout).toMatch(/id: L1\n\s+title: A\n\s+status: todo/);
    expect(planText(dir)).not.toBe(staged);
  });

  it('start : premier commit du dépôt citant un lot, plan stagé jamais commité — démarrage sauté, message, avertissement', () => {
    const dir = gitRepo();
    raf(dir, 'init', '--no-hook');
    raf(dir, 'add', 'A');
    writeFileSync(join(dir, 'cadence.yaml'), 'hook:\n  autostart: start\n');
    raf(dir, 'hook', 'install');
    const env = rafEnv();
    writeFileSync(join(dir, 'src.txt'), 'x');
    git(dir, 'add', '-A');
    expect(git(dir, 'rev-parse', '--verify', '-q', 'HEAD').status).not.toBe(0);
    const staged = git(dir, 'show', ':.cadence/raf.yaml').stdout;
    const r = spawnSync('git', ['commit', '-qm', 'feat(L1): a'], { cwd: dir, env, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('plan modifié non commité : démarrage automatique sauté');
    expect(r.stderr).toContain('L1 est encore todo');
    expect(git(dir, 'show', 'HEAD:.cadence/raf.yaml').stdout).toBe(staged);
    expect(raf(dir, 'show', 'L1').out).toContain('todo');
    expect(git(dir, 'status', '--porcelain').stdout).toBe('');
  });

  it('start : plan modifié non stagé + commit partiel — rien n\'est démarré, le commit suivant ne remet rien à todo', () => {
    const { dir, env } = project('start');
    raf(dir, 'add', 'C');
    writeFileSync(join(dir, 'a.txt'), 'a');
    git(dir, 'add', 'a.txt');
    const r = spawnSync('git', ['commit', '-qm', 'feat(L1): a', 'a.txt'], { cwd: dir, env, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('plan modifié non commité : démarrage automatique sauté');
    expect(r.stderr).toContain('L1 est encore todo');
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').stdout.trim()).toBe('a.txt');
    // Pas de « MM » : l'index ne porte pas de plan différent de celui de l'arbre de travail.
    expect(git(dir, 'status', '--porcelain').stdout.trim()).toBe('M .cadence/raf.yaml');
    writeFileSync(join(dir, 'b.txt'), 'b');
    git(dir, 'add', 'b.txt');
    expect(spawnSync('git', ['commit', '-qm', 'feat(L2): b'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').stdout.trim()).toBe('b.txt');
    expect(git(dir, 'show', 'HEAD:.cadence/raf.yaml').stdout).toMatch(/id: L1\n\s+title: A\n\s+status: todo/);
    expect(raf(dir, 'show', 'L1').out).toContain('todo');
    expect(raf(dir, 'show', 'L2').out).toContain('doing');
  });

  it('plan en lecture seule : refuse ne propose pas raf start, start ne démarre rien', () => {
    for (const mode of ['refuse', 'start']) {
      const { dir, env } = project(mode);
      writeFileSync(join(dir, 'cadence.yaml'), `hook:\n  autostart: ${mode}\nplan:\n  lots: lots\n`);
      const plan = planText(dir);
      const r = work(dir, env, 'feat(L1): a');
      if (mode === 'refuse') {
        expect(r.status).not.toBe(0);
        expect(r.stderr).toContain('L1 est encore todo');
        expect(r.stderr).not.toContain('raf start');
      } else {
        expect(r.status).toBe(0);
        expect(r.stderr).not.toContain('était todo');
      }
      expect(planText(dir)).toBe(plan);
    }
  });

  it('un lot récurrent n\'est ni refusé ni démarré', () => {
    for (const mode of ['refuse', 'start']) {
      const { dir, env } = project(mode);
      raf(dir, 'add', 'Veille', '--every', '7');
      git(dir, 'add', '.cadence/raf.yaml');
      expect(spawnSync('git', ['commit', '-qm', 'chore(L3): plan'], { cwd: dir, env, encoding: 'utf8' }).status).toBe(0);
      const plan = planText(dir);
      expect(work(dir, env, 'feat(L3): veille').status).toBe(0);
      expect(planText(dir)).toBe(plan);
    }
  });

  it('CADENCE_COMMIT_MESSAGE donne le message au hook (refuse, puis start)', () => {
    const refuse = project('refuse');
    const r = spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'wip'], { cwd: refuse.dir, env: { ...refuse.env, CADENCE_COMMIT_MESSAGE: 'feat(L1): a' }, encoding: 'utf8' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('raf start L1');
    const start = project('start');
    const s = spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'wip'], { cwd: start.dir, env: { ...start.env, CADENCE_COMMIT_MESSAGE: 'feat(L1): a' }, encoding: 'utf8' });
    expect(s.status).toBe(0);
    expect(raf(start.dir, 'show', 'L1').out).toContain('doing');
  });
});
