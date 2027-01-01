import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { writesPlan } from '../src/cli/attente-commands.js';
import { holdRepo, readPending } from '../src/repo/repo-held.js';
import { lastDelivery } from '../src/session/state.js';
import { edit, fx, planOf, ship } from './l469-fixture.js';
import { executerRun } from '../v2/src/run/run.js';
import type { Executeur } from '../v2/src/session/claude.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// Revue L893 r1 : M1 — raf spec <id> on|off et le marquage livré de cadence deliver écrivaient le plan pendant une porte ; M2 — une écriture mise en
// attente n'était validée que par l'existence de son lot : un raf todo d'un lot qui a un commit, joué plus tard, bloquait toutes les suivantes.

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-29T11:00:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const planText = (dir: string) => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
const porte = (dir: string) => holdRepo(dir, 'porte', 'cadence verify --gate abc1234');

/** L1 doing avec un commit de travail, L2 et L3 todo ; tout commité. */
function project(): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  for (const t of ['Lot intégré', 'Autre lot', 'Troisième lot']) raf(dir, 'add', t);
  raf(dir, 'start', 'L1');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): travail');
  return dir;
}

describe('revue L893 r1 (M2) : une écriture est jouée à blanc avant sa mise en attente', () => {
  it('le cas de la revue : raf todo d un lot qui a un commit est refusé tout de suite, la note qui suit passe à l application', () => {
    const dir = project();
    const plan = planText(dir);
    const unhold = porte(dir);
    try {
      const todo = raf(dir, 'todo', 'L1');
      expect(todo.code).toBe(2);
      expect(todo.err).toMatch(/refusé avant la mise en attente.*L1 a 1 commit\(s\) qui le citent /);
      // Une transition refusée (raf status sans plan.states) : même refus.
      expect(raf(dir, 'status', 'L2', '--back').code).toBe(2);
      expect(raf(dir, 'note', 'L2', 'ensuite').code).toBe(0);
      expect(readPending(dir).map((w) => w.argv.join(' '))).toEqual(['note L2 ensuite']);
      expect(planText(dir)).toBe(plan);
    } finally {
      unhold();
    }
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/1 écriture\(s\) appliquée\(s\)/);
    expect(r.out).not.toMatch(/restée/);
  });

  it('jouée après l attente déjà là : start puis todo du même lot passent, dans l ordre ; un move vers un lot absent est refusé', () => {
    const dir = project();
    const unhold = porte(dir);
    try {
      expect(raf(dir, 'start', 'L2').code).toBe(0);
      // Sur le plan du disque, L2 est todo : seul le jeu après le start en attente rend ce todo valide.
      const todo = raf(dir, 'todo', 'L2', '--reason', 'pas maintenant');
      expect(todo.code, todo.err).toBe(0);
      expect(raf(dir, 'move', 'L3', '--before', 'L99').code).toBe(2);
      expect(raf(dir, 'drop', 'L3', '--reason', 'plus utile').code).toBe(0);
      // Un drop en attente : le second est refusé (L3 serait déjà clos).
      expect(raf(dir, 'drop', 'L3', '--reason', 'plus utile').code).toBe(2);
      expect(readPending(dir).map((w) => w.argv[0])).toEqual(['start', 'todo', 'drop']);
    } finally {
      unhold();
    }
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/3 écriture\(s\) appliquée\(s\)/);
    expect(planText(dir)).toMatch(/id: L2\n {4}title: Autre lot\n {4}status: todo/);
    expect(planText(dir)).toMatch(/id: L3\n {4}title: Troisième lot\n {4}status: dropped/);
  });

  it('le jeu à blanc n écrit rien : ni plan, ni archive', () => {
    const dir = project();
    raf(dir, 'done', 'L1');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'plan: L1 done');
    const plan = planText(dir);
    const unhold = porte(dir);
    try {
      expect(raf(dir, 'archive').code).toBe(0);
      expect(planText(dir)).toBe(plan);
      expect(git(dir, 'status', '--porcelain', '--', '.cadence').stdout).toBe('');
    } finally {
      unhold();
    }
  });
});

describe('revue L893 r1 (M1) : raf spec on|off suit la règle d attente', () => {
  it('pendant une porte, raf spec L2 on est mis en attente, le plan ne bouge pas ; appliqué ensuite', () => {
    const dir = project();
    const plan = planText(dir);
    const unhold = porte(dir);
    try {
      const r = raf(dir, 'spec', 'L2', 'on');
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(/mis en attente : raf spec L2 on/);
      expect(planText(dir)).toBe(plan);
    } finally {
      unhold();
    }
    expect(raf(dir, 'attente', 'appliquer').code).toBe(0);
    expect(planText(dir)).toMatch(/spec: true/);
  });

  it('spec check, qa, green et reseal ne sont pas des écritures du plan', () => {
    const c = (rest: string[]) => ({ rest, values: {} }) as Parameters<typeof writesPlan>[1];
    expect(writesPlan('spec', c(['L2', 'on']))).toBe(true);
    expect(writesPlan('spec', c(['L2', 'off']))).toBe(true);
    for (const rest of [['check', 'docs/specs/a/fiche.yaml'], ['qa', 'docs/specs/a/fiche.yaml'], ['green', 'L2'], ['reseal', 'L2', 'test/a.test.ts']]) expect(writesPlan('spec', c(rest))).toBe(false);
  });
});

describe('revue L893 r1 (M1) : le marquage livré de cadence deliver suit la règle d attente', () => {
  const deliver = (dir: string) => run(['deliver'], { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: () => {}, err: () => {}, now: () => new Date('2026-11-29T11:00:00Z') });
  const cli = (dir: string) => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, go: () => run(['deliver'], { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-29T11:00:00Z') }) };
  };

  it('livré pendant une porte : delivered: va dans le plan en attente, raf attente appliquer le pose et commite le plan', async () => {
    const f = fx();
    expect(await deliver(f.dir)).toBe(0); // première ligne du journal
    ship(f, ['src/a.ts'], 'feat(L1): a');
    edit(f, (p) => p.setStatus('L1', 'done', '2026-11-29'));
    const plan = planText(f.dir);
    const unhold = porte(f.dir);
    const c = cli(f.dir);
    try {
      expect(await c.go(), c.err.join('\n')).toBe(0);
      expect(c.out.join('\n')).toMatch(/lots livrés : L1 — delivered: mis en attente : raf deliver --marquer L1 --sha [0-9a-f]{40} --jour 2026-11-29/);
      expect(planText(f.dir)).toBe(plan);
    } finally {
      unhold();
    }
    const r = raf(f.dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/lots marqués livrés : L1 .*plan commité/);
    expect(planOf(f).lot('L1').delivered).toEqual({ date: '2026-11-29', sha: lastDelivery(f.state) });
    expect(readPending(f.dir)).toEqual([]);
  });

  it('dépôt libre : delivered: s écrit tout de suite, comme avant', async () => {
    const f = fx();
    expect(await deliver(f.dir)).toBe(0);
    ship(f, ['src/a.ts'], 'feat(L1): a');
    edit(f, (p) => p.setStatus('L1', 'done', '2026-11-29'));
    expect(await deliver(f.dir)).toBe(0);
    expect(planOf(f).lot('L1').delivered?.date).toBe('2026-11-29');
  });

  it('--marquer est réservé au plan en attente', () => {
    const dir = project();
    const r = raf(dir, 'deliver', '--marquer', 'L1', '--sha', 'abc', '--jour', '2026-11-29');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--marquer est réservé au plan en attente/);
  });
});

// Revue L893 r1 (m1, m2) : ce que fait un cadence run quand sa session touche le plan.
describe('revue L893 r1 : un cadence run dont la session touche le plan', () => {
  const RAF_JS = () => join(testPackage(), 'bin/raf.js');
  const sh = (cwd: string, env: NodeJS.ProcessEnv, cmd: string, ...args: string[]) => spawnSync(cmd, args, { cwd, env, encoding: 'utf8' });
  const sortie = (s: string) => JSON.stringify({ session_id: s, total_cost_usd: 0, result: 'fini', subtype: 'success' });
  /** Un dépôt avec son plan (L1), une porte verte, le hook raf installé ; un `raf` réel en tête du PATH. */
  function runProject(): { dir: string; env: NodeJS.ProcessEnv } {
    const dir = gitRepo(tempDir());
    raf(dir, 'init', '--no-hook');
    raf(dir, 'add', 'Lot du lead');
    writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  test: "true"\n');
    raf(dir, 'hook', 'install');
    const bin = tempDir();
    writeFileSync(join(bin, 'raf'), `#!/bin/sh\nexec node "${RAF_JS()}" "$@"\n`);
    chmodSync(join(bin, 'raf'), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, RAF_TODAY: '2026-11-29' };
    sh(dir, env, 'git', 'add', '-A');
    expect(sh(dir, env, 'git', 'commit', '-qm', 'chore: plan').status).toBe(0);
    return { dir, env };
  }
  /** La session écrit une note dans le plan de son worktree et la commite. */
  const noteDuRun = (wt: string, env: NodeJS.ProcessEnv) => {
    expect(sh(wt, env, 'raf', 'note', 'L1', 'écrite par le run').status).toBe(0);
    sh(wt, env, 'git', 'add', '.cadence/raf.yaml');
    expect(sh(wt, env, 'git', 'commit', '-qm', 'feat(L1): note du run').status).toBe(0);
  };

  it('m2 — e2e : une écriture du lead faite après que la session a touché le plan va dans l attente, que le run applique en rendant le dépôt', () => {
    const { dir, env } = runProject();
    let lead: ReturnType<typeof sh> | undefined;
    const exec: Executeur = (_args, o) => {
      noteDuRun(o.cwd, env);
      lead = sh(dir, env, 'raf', 'note', 'L1', 'écrite par le lead');
      return { stdout: sortie('s1'), code: 0 };
    };
    const lignes: string[] = [];
    const e = executerRun({ repo: dir, demande: 'Note L1', exec, out: (l) => lignes.push(l), raf: RAF_JS() });
    expect(lead?.status, lead?.stderr).toBe(0);
    expect(lead?.stdout).toMatch(/mis en attente : raf note L1 écrite par le lead/);
    expect(e.etat, e.detail).toBe('integre');
    expect(lignes.join('\n')).toMatch(/plan en attente : 1 écriture\(s\) appliquée\(s\)/);
    const plan = readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
    expect(plan).toMatch(/écrite par le run/);
    expect(plan).toMatch(/écrite par le lead/);
    expect(readPending(dir)).toEqual([]);
  });

  it('m1 — une écriture faite tout de suite (le worktree ne touchait pas encore le plan), puis la session touche le plan : intégration refusée, rien de perdu', () => {
    const { dir, env } = runProject();
    let lead: ReturnType<typeof sh> | undefined;
    const exec: Executeur = (_args, o) => {
      lead = sh(dir, env, 'raf', 'note', 'L1', 'écrite par le lead');
      noteDuRun(o.cwd, env);
      return { stdout: sortie('s1'), code: 0 };
    };
    const e = executerRun({ repo: dir, demande: 'Note L1', exec, out: () => {}, raf: RAF_JS() });
    expect(lead?.status, lead?.stderr).toBe(0);
    expect(lead?.stderr).toMatch(/écrit tout de suite \(L893\)/);
    expect(e.etat).toBe('refus-integration');
    expect(e.detail).toMatch(/modifications non commitées dans l'arbre principal .* que le run modifie aussi : \.cadence\/raf\.yaml/);
    // Rien de perdu : l'écriture du lead reste dans l'arbre principal, la note du run sur la branche du run.
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toMatch(/écrite par le lead/);
    expect(sh(dir, env, 'git', 'show', `${e.branche}:.cadence/raf.yaml`).stdout).toMatch(/écrite par le run/);
  });
});
