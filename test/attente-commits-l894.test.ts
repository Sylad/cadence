import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { holdRepo, PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { executerRun } from '../v2/src/run/run.js';
import type { Executeur } from '../v2/src/session/claude.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L894 : appliquer le plan en attente commite chaque écriture à part, dans l'ordre, au message habituel de raf. Vécu 26-11 (compte pro) et 29-11 : cinq
// écritures (review + add + add + done de L927, add de L957) appliquées en un seul diff non commité de .cadence/raf.yaml, commité à la main par le lead.

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-29T15:00:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');
const subjects = (dir: string, since: string) => git(dir, 'log', '--reverse', '--format=%s', `${since}..HEAD`).split('\n').filter(Boolean);
const planDirt = (dir: string) => git(dir, 'status', '--porcelain', '-uall', '--', '.cadence/raf.yaml', '.cadence/archive');
const porte = (dir: string) => holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
const lot = (dir: string, id: string) => Plan.load(join(dir, '.cadence/raf.yaml')).lot(id);

/** L1 doing avec un commit de travail, L2 todo ; tout commité. */
function project(): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  for (const t of ['Lot du run', 'Autre lot']) raf(dir, 'add', t);
  raf(dir, 'start', 'L1');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): travail');
  return dir;
}

describe('L894 : chaque écriture appliquée depuis l attente devient son propre commit de plan', () => {
  it('le vécu du 29-11 : review, add, add, done, add — cinq commits dans l ordre, plan propre, la revue garde son --vu', () => {
    const dir = project();
    const vu = head(dir);
    const unhold = porte(dir);
    try {
      for (const argv of [['review', 'L1', 'conforme'], ['add', 'Suite A'], ['add', 'Suite B'], ['done', 'L1'], ['add', 'Publication rouge']]) {
        const r = raf(dir, ...argv);
        expect(r.code, r.err).toBe(0);
        expect(r.out).toMatch(/mis en attente/);
      }
      expect(readPending(dir)[0]!.argv).toEqual(['review', 'L1', 'conforme', '--vu', vu]);
    } finally {
      unhold();
    }
    // Un commit qui cite L1 arrive avant l'application : la revue reste celle du sha relu.
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): après la revue');
    const avant = head(dir);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(subjects(dir, avant)).toEqual([
      'plan: L1 revue de code enregistrée', 'plan: L3 ajouté', 'plan: L4 ajouté', 'plan: L1 terminé', 'plan: L5 ajouté',
    ]);
    expect(r.out.match(/^plan commité \w+ : plan: /gm)).toHaveLength(5);
    expect(r.out).toMatch(/plan en attente : 5 écriture\(s\) appliquée\(s\) — chacune commitée$/m);
    expect(planDirt(dir)).toBe('');
    expect(readPending(dir)).toEqual([]);
    expect(lot(dir, 'L1').review?.commit).toBe(vu);
    expect(lot(dir, 'L1').status).toBe('done');
    // Chaque commit ne porte que le plan.
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD')).toBe('.cadence/raf.yaml');
  });

  // L982 : une écriture qui échoue n'arrête plus l'application ; elle seule reste en attente.
  it('une écriture qui échoue reste en attente, et c est dit ; les autres sont jouées et commitées chacune', () => {
    const dir = project();
    writeFileSync(join(dir, PENDING_PLAN), stringify([
      { date: '2026-11-29T14:00:00.000Z', tenu: 'porte', argv: ['note', 'L2', 'première'] },
      { date: '2026-11-29T14:01:00.000Z', tenu: 'porte', argv: ['note', 'L99', 'lot inconnu'] },
      { date: '2026-11-29T14:02:00.000Z', tenu: 'porte', argv: ['add', 'Jamais joué'] },
    ]));
    const avant = head(dir);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(1);
    expect(subjects(dir, avant)).toEqual(['plan: L2 note ajoutée', 'plan: L3 ajouté']);
    expect(r.out).toMatch(/2 écriture\(s\) appliquée\(s\), 1 restée\(s\) en attente \(échec de raf note L99 lot inconnu\)/);
    expect(readPending(dir).map((w) => w.argv)).toEqual([['note', 'L99', 'lot inconnu']]);
    expect(planDirt(dir)).toBe('');
  });

  it('un commit de plan refusé arrête l application après l écriture jouée : elle reste dans l arbre, les suivantes en attente', () => {
    const dir = project();
    writeFileSync(join(dir, PENDING_PLAN), stringify([
      { date: '2026-11-29T14:00:00.000Z', tenu: 'porte', argv: ['note', 'L2', 'passe'] },
      { date: '2026-11-29T14:01:00.000Z', tenu: 'porte', argv: ['add', 'Refusé au commit'] },
      { date: '2026-11-29T14:02:00.000Z', tenu: 'porte', argv: ['note', 'L2', 'ensuite'] },
    ]));
    const hooks = join(dir, '.git', 'hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'commit-msg'), '#!/bin/sh\nif grep -q "ajouté$" "$1"; then echo "ajout refusé" >&2; exit 1; fi\n', { mode: 0o755 });
    const avant = head(dir);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(1);
    expect(subjects(dir, avant)).toEqual(['plan: L2 note ajoutée']);
    expect(r.out).toMatch(/plan non commité \(ajout refusé\) après raf add Refusé au commit : \.cadence\/raf\.yaml à commiter/);
    expect(r.out).toMatch(/2 écriture\(s\) appliquée\(s\), 1 restée\(s\) en attente \(commit du plan refusé après raf add Refusé au commit\)/);
    expect(readPending(dir).map((w) => w.argv)).toEqual([['note', 'L2', 'ensuite']]);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toMatch(/Refusé au commit/);
    expect(planDirt(dir)).toBe('M .cadence/raf.yaml');
  });

  it('un plan que le lead avait déjà modifié sans le commiter n est pas emporté : appliqué, non commité, et la ligne le dit', () => {
    const dir = project();
    expect(raf(dir, 'note', 'L2', 'du lead, non commitée').code).toBe(0);
    writeFileSync(join(dir, PENDING_PLAN), stringify([{ date: '2026-11-29T14:00:00.000Z', tenu: 'porte', argv: ['add', 'Depuis l attente'] }]));
    const avant = head(dir);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(head(dir)).toBe(avant);
    expect(r.out).toMatch(/1 écriture\(s\) appliquée\(s\) — le plan avait déjà des modifications non commitées \(\.cadence\/raf\.yaml\) : modifié, à commiter avec elles/);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toMatch(/Depuis l attente/);
  });
});

describe('L894 : à la fin d un cadence run', () => {
  const RAF_JS = () => join(testPackage(), 'bin/raf.js');
  const sh = (cwd: string, env: NodeJS.ProcessEnv, cmd: string, ...args: string[]) => spawnSync(cmd, args, { cwd, env, encoding: 'utf8' });
  const sortie = (s: string) => JSON.stringify({ session_id: s, total_cost_usd: 0, result: 'fini', subtype: 'success' });

  it('e2e : les écritures du lead mises en attente pendant le run deviennent chacune un commit, aucun diff de plan laissé', () => {
    const dir = gitRepo(tempDir());
    raf(dir, 'init', '--no-hook');
    raf(dir, 'add', 'Lot du lead');
    writeFileSync(join(dir, 'cadence.yaml'), 'orchestrate:\n  test: "true"\n');
    raf(dir, 'hook', 'install');
    const bin = tempDir();
    writeFileSync(join(bin, 'raf'), `#!/bin/sh\nexec node "${RAF_JS()}" "$@"\n`);
    chmodSync(join(bin, 'raf'), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, RAF_TODAY: '2026-11-29' };
    sh(dir, env, 'git', 'add', '-A');
    expect(sh(dir, env, 'git', 'commit', '-qm', 'chore: plan').status).toBe(0);
    const leads: ReturnType<typeof sh>[] = [];
    // La session touche le plan de son worktree : les écritures du lead sont retenues (L893), puis appliquées par le run en rendant le dépôt.
    const exec: Executeur = (_args, o) => {
      expect(sh(o.cwd, env, 'raf', 'note', 'L1', 'écrite par le run').status).toBe(0);
      sh(o.cwd, env, 'git', 'add', '.cadence/raf.yaml');
      expect(sh(o.cwd, env, 'git', 'commit', '-qm', 'feat(L1): note du run').status).toBe(0);
      leads.push(sh(dir, env, 'raf', 'add', 'Suite du lead'), sh(dir, env, 'raf', 'note', 'L1', 'écrite par le lead'));
      return { stdout: sortie('s1'), code: 0 };
    };
    const lignes: string[] = [];
    const e = executerRun({ repo: dir, demande: 'Note L1', exec, out: (l) => lignes.push(l), raf: RAF_JS() });
    for (const l of leads) expect(l.stdout).toMatch(/mis en attente/);
    expect(e.etat, e.detail).toBe('integre');
    expect(lignes.join('\n')).toMatch(/plan en attente : 2 écriture\(s\) appliquée\(s\) — chacune commitée/);
    expect(git(dir, 'log', '--format=%s', '-3').split('\n')).toEqual(['plan: L1 note ajoutée', 'plan: L2 ajouté', 'feat(L1): note du run']);
    expect(planDirt(dir)).toBe('');
    expect(readPending(dir)).toEqual([]);
  });
});
