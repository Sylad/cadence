import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { commitPaths } from '../src/git.js';
import { Plan } from '../src/plan/plan.js';
import { playedDry } from '../src/plan/plan-dry.js';
import { deferPlanWrite, holderHere, holdRepo, readPending } from '../src/repo/repo-held.js';
import { commit, gitRepo, tempDir } from './helpers.js';

// Revue L893 r2 : B1 — le jeu à blanc d'un deliver --marquer en attente écrivait et commitait le plan pendant la porte (markDelivered relit le plan
// par reloaded(), hors du plan gardé en mémoire) ; M3 — refreshArticles écrivait et commitait le plan pendant une porte (projet avec docs.articles).

const DAY = '2026-11-29';
const io = (dir: string, out: string[], err: string[]) => ({ cwd: dir, env: { RAF_TODAY: DAY }, out: (l: string) => out.push(l), err: (l: string) => err.push(l), now: () => new Date('2026-11-29T11:00:00Z'), stdin: () => '' });
function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, io(dir, out, err));
  return { code, out: out.join('\n'), err: err.join('\n') };
}
async function deliver(dir: string) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(['deliver'], io(dir, out, err));
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD').stdout.trim();
const planText = (dir: string) => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
const dirty = (dir: string) => git(dir, 'status', '--porcelain', '--untracked-files=all', '--', '.cadence/raf.yaml', '.cadence/archive').stdout;
const porte = (dir: string) => holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
const pending = (dir: string) => readPending(dir).map((w) => w.argv.join(' '));
const write = (dir: string, file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};

/** Le script de la revue : L1 done et commité (un commit le cite), L2 todo. */
function doneProject(): { dir: string; sha: string } {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  for (const t of ['A', 'B']) raf(dir, 'add', t);
  raf(dir, 'start', 'L1');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): w');
  expect(raf(dir, 'done', 'L1', '--force').code).toBe(0);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan done');
  return { dir, sha: head(dir) };
}

describe('revue L893 r2 (B1) : le jeu à blanc n écrit ni ne commite jamais', () => {
  it('le script de la revue : deliver --marquer en attente, puis raf note pendant la porte — plan et HEAD inchangés ; appliqué ensuite', () => {
    const { dir, sha } = doneProject();
    const unhold = porte(dir);
    try {
      deferPlanWrite(dir, holderHere(dir)!, ['deliver', '--marquer', 'L1', '--sha', sha, '--jour', DAY], new Date('2026-11-29T11:00:00Z'));
      const plan = planText(dir);
      const note = raf(dir, 'note', 'L2', 'pendant la porte');
      expect(note.code, note.err).toBe(0);
      expect(note.out).toMatch(/mis en attente/);
      expect(planText(dir)).toBe(plan);
      expect(planText(dir)).not.toMatch(/delivered/);
      expect(head(dir)).toBe(sha);
      expect(dirty(dir)).toBe('');
      // Le jeu voit ce que les écritures déjà jouées ont posé : rien n'est refusé à tort après un marquage en attente.
      expect(raf(dir, 'title', 'L2', 'B bis').code).toBe(0);
      expect(head(dir)).toBe(sha);
      expect(pending(dir)).toEqual([`deliver --marquer L1 --sha ${sha} --jour ${DAY}`, 'note L2 pendant la porte', 'title L2 B bis']);
    } finally {
      unhold();
    }
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/lots marqués livrés : L1 .*plan commité/);
    expect(r.out).toMatch(/3 écriture\(s\) appliquée\(s\)/);
    expect(Plan.load(join(dir, '.cadence/raf.yaml')).lot('L1').delivered).toEqual({ date: DAY, sha });
    expect(git(dir, 'log', '--format=%s', `${sha}..HEAD`).stdout).toMatch(/L1/);
  });

  it('la garde est à l écriture, pas au chargement : un plan lu hors du jeu (Plan.load, reloaded) ne sauve rien, commitPaths ne commite rien', () => {
    const { dir, sha } = doneProject();
    const file = join(dir, '.cadence/raf.yaml');
    const before = planText(dir);
    const outside = Plan.load(file);
    playedDry(() => {
      const direct = Plan.load(file);
      direct.note('L2', 'à blanc', DAY);
      direct.save();
      const again = outside.reloaded();
      again.note('L2', 'encore', DAY);
      again.save();
      expect(outside.reloaded()).toBe(again); // un seul plan en mémoire par chemin
      outside.save();
      writeFileSync(join(dir, 'x.txt'), 'x');
      expect(commitPaths(dir, ['x.txt'], 'chore: à blanc')).toBe('à blanc');
    });
    expect(planText(dir)).toBe(before);
    expect(head(dir)).toBe(sha);
    expect(git(dir, 'diff', '--cached', '--name-only').stdout).toBe('');
    // Hors du jeu, tout écrit de nouveau.
    const plan = Plan.load(file);
    plan.note('L2', 'pour de vrai', DAY);
    plan.save();
    expect(planText(dir)).toMatch(/pour de vrai/);
    expect(commitPaths(dir, ['.cadence/raf.yaml'], 'plan: note')).not.toBe('à blanc');
    expect(head(dir)).not.toBe(sha);
  });
});

/** Dépôt poussé : L1 visible et terminé, doté d'une Nouveauté ; cadence.yaml déclare un article voisin (docs.articles). */
function withArticles(): string {
  const origin = tempDir();
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = join(tempDir(), 'demo');
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@e.x');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  const plan = Plan.create(join(dir, '.cadence/raf.yaml'), 'demo', 'L', '2026-11-01');
  plan.add('Alertes', '2026-11-01', { visible: true });
  plan.setStatus('L1', 'done', DAY);
  plan.save();
  write(dir, 'docs/nouveautes/2026-11-29-alertes.md', '---\ntitle: Alertes météo plus claires\ndate: 2026-11-29\ncreated: 2026-11-29T10:00+01:00\nlots: [L1]\n---\nTexte.\n');
  write(dir, 'cadence.yaml', 'deliver:\n  ci: none\n  verify:\n    - command: "true"\ndocs:\n  articles:\n    - { repo: ../codex, file: cas.md }\n');
  write(dir, 'README.md', 'demo\n');
  git(dir, 'add', '.');
  commit(dir, 'chore: plan');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  return dir;
}

describe('revue L893 r2 (M3) : l article à rafraîchir de cadence deliver suit la règle d attente', () => {
  const shipL1 = (dir: string) => {
    write(dir, 'src/a.ts', 'x');
    git(dir, 'add', '--', 'src/a.ts');
    commit(dir, 'feat(L1): alertes');
    git(dir, 'push', '-q');
    return head(dir);
  };

  it('livré pendant une porte : ni plan écrit ni commit, l ouverture du lot va dans l attente ; une écriture tapée ensuite ne l écrit pas non plus', async () => {
    const dir = withArticles();
    expect((await deliver(dir)).code).toBe(0); // point de départ
    const sha = shipL1(dir);
    const plan = planText(dir);
    const unhold = porte(dir);
    try {
      const r = await deliver(dir);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(new RegExp(`lots livrés : L1 — delivered: mis en attente : raf deliver --marquer L1 --sha ${sha} --jour ${DAY}`));
      expect(r.out).toMatch(new RegExp(`article à rafraîchir : L2 — mis en attente : raf deliver --articles L1 --sha ${sha} --jour ${DAY}`));
      expect(r.out).not.toMatch(/plan commité|plan modifié/);
      expect(planText(dir)).toBe(plan);
      expect(head(dir)).toBe(sha);
      expect(dirty(dir)).toBe('');
      // B1 sur ce chemin : le jeu à blanc rejoue les deux lignes deliver avant la note.
      const note = raf(dir, 'note', 'L1', 'pendant la porte');
      expect(note.code, note.err).toBe(0);
      expect(planText(dir)).toBe(plan);
      expect(head(dir)).toBe(sha);
      expect(dirty(dir)).toBe('');
      expect(pending(dir)).toEqual([`deliver --marquer L1 --sha ${sha} --jour ${DAY}`, `deliver --articles L1 --sha ${sha} --jour ${DAY}`, 'note L1 pendant la porte']);
    } finally {
      unhold();
    }
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/lots marqués livrés : L1 .*plan commité/);
    expect(r.out).toMatch(/article à rafraîchir : L2 « Article demo à rafraîchir » ouvert \(plan commité [0-9a-f]+\)/);
    const after = Plan.load(join(dir, '.cadence/raf.yaml'));
    expect(after.lot('L1').delivered).toEqual({ date: DAY, sha });
    expect(after.lot('L2').notes[0].text).toContain('« Alertes météo plus claires »');
    expect(after.lots().filter((l) => /Article/.test(l.title))).toHaveLength(1);
    expect(pending(dir)).toEqual([]);
  });

  it('dépôt libre : le lot de l article s ouvre et se commite tout de suite, comme avant', async () => {
    const dir = withArticles();
    expect((await deliver(dir)).code).toBe(0);
    shipL1(dir);
    const r = await deliver(dir);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/article à rafraîchir : L2 « Article demo à rafraîchir » ouvert \(plan commité/);
    expect(pending(dir)).toEqual([]);
  });

  it('--articles est réservé au plan en attente', () => {
    const { dir } = doneProject();
    const r = raf(dir, 'deliver', '--articles', 'L1', '--sha', 'abc', '--jour', DAY);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--articles est réservé au plan en attente/);
  });
});
