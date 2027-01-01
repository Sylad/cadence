import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { writesPlan } from '../src/cli/attente-commands.js';
import { HELD_DIR, holdRepo, readPending } from '../src/repo/repo-held.js';
import { processStart } from '../src/proc.js';
import { gitRepo, tempDir } from './helpers.js';

// L893 (absorbe L825 et L862) : raf review / raf done d'un lot intégré allaient dans plan-en-attente.yaml tant qu'un autre cadence run tenait le dépôt
// (~45 min, vécu 26-11 et 29-11 : L943 et L944 conformes, bloqués derrière le run de L865), alors que raf drop écrivait le plan tout de suite (L948).
// Règle unique : toute écriture de raf est retenue par une porte, ou par un run dont le worktree touche ce qu'elle écrit ; sinon elle passe tout de suite.

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-29T11:00:00Z'), stdin: () => '' }) as number;
  } catch (e) {
    return { code: -1, out: out.join('\n'), err: `${err.join('\n')}${(e as Error).message}` };
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const planText = (dir: string) => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
const D1 = (dir: string) => readFileSync(join(dir, '.cadence/demandes/D-1.json'), 'utf8');

/**
 * Un dépôt : L1 doing avec un commit, L2 et L3 todo, L4 doing sans commit, L5 récurrent, une demande D-1 ; tout commité. `states` : un cadence.yaml
 * qui déclare des états détaillés (raf status).
 */
function project(states = false): string {
  const dir = gitRepo(tempDir());
  if (states) writeFileSync(join(dir, 'cadence.yaml'), 'plan:\n  states: { a_faire: todo, code: doing, termine: done, abandonne: dropped }\n  doneState: termine\n');
  raf(dir, 'init', '--no-hook');
  raf(dir, 'add', 'Lot intégré');
  raf(dir, 'add', 'Autre lot');
  raf(dir, 'add', 'Troisième lot');
  raf(dir, 'add', 'Lot démarré sans commit');
  raf(dir, 'add', 'Lot récurrent', '--every', '7');
  raf(dir, 'start', 'L1');
  raf(dir, 'start', 'L4');
  mkdirSync(join(dir, '.cadence/demandes'), { recursive: true });
  writeFileSync(join(dir, '.cadence/demandes/D-1.json'), `${JSON.stringify({ id: 'D-1', texte: 'Le texte', date: '2026-11-20', etat: 'ouverte', preuve: '' }, null, 1)}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  writeFileSync(join(dir, 'code.txt'), 'travail');
  git(dir, 'add', 'code.txt');
  git(dir, 'commit', '-qm', 'feat(L1): travail');
  return dir;
}

/** Un cadence run qui tient main avec son worktree ; `touche` : le fichier qu'il y change (commité). Rend la fonction qui le libère. */
function runHolding(dir: string, touche: string): () => void {
  const wt = join(tempDir(), 'wt');
  expect(git(dir, 'worktree', 'add', '-q', '-b', 'cadence/run-1', wt, 'HEAD').status).toBe(0);
  mkdirSync(join(wt, touche, '..'), { recursive: true });
  writeFileSync(join(wt, touche), 'du run\n');
  git(wt, 'add', '-A');
  git(wt, 'commit', '-qm', 'feat(L3): run');
  const held = join(dir, '.git', 'cadence', HELD_DIR);
  mkdirSync(held, { recursive: true });
  const file = join(held, `run-${process.pid}.json`);
  writeFileSync(file, JSON.stringify({ pid: process.pid, start: processStart(process.pid), kind: 'run', label: 'cadence run 1', branch: 'main', since: '2026-11-29T10:30:00Z', worktree: wt }));
  return () => spawnSync('rm', ['-f', file]);
}

/** Une écriture par commande qui écrit le plan ou le registre (L893 : drop, todo, status… suivent la règle de add, note, done, review). */
const ECRITURES: string[][] = [
  ['add', 'Nouveau lot'],
  ['note', 'L2', 'une note'],
  ['start', 'L2'],
  ['done', 'L1'],
  ['drop', 'L2', '--reason', 'doublon'],
  ['todo', 'L4'],
  ['title', 'L2', 'Nouveau titre'],
  ['uses', 'L2'],
  ['move', 'L3', '--before', 'L2'],
  ['public', 'L2', 'Titre public'],
  ['screen', 'L2', 'none'],
  ['estimate', 'L2', '3'],
  ['visible', 'L2', 'on'],
  ['ignore', 'chore: plan'],
  ['docs-ok', 'L2', '--reason', 'rien à dire'],
  ['status', 'L2', 'code'],
  ['spec', 'L2', 'on'],
  ['review', 'L1', 'conforme'],
  ['ux', 'L1', 'lisible'],
  ['plan', 'L2', '2026-12-01..2026-12-02'],
  ['archive'],
  ['demande', 'D-1', 'precision', 'une précision'],
];

describe('L893 (1) : toute écriture de raf suit la même règle d attente', () => {
  it.each(ECRITURES.map((a) => [a.join(' '), a]))('porte dans l arbre principal : raf %s va dans le plan en attente, le plan et le registre ne bougent pas', (_, argv) => {
    const dir = project(argv[0] === 'status');
    const plan = planText(dir), d1 = D1(dir);
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      const r = raf(dir, ...argv);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(new RegExp(`mis en attente : raf ${argv[0]}`));
      expect(planText(dir)).toBe(plan);
      expect(D1(dir)).toBe(d1);
      expect(readPending(dir).map((w) => w.argv[0])).toEqual([argv[0]]);
    } finally {
      unhold();
    }
  });

  it('les lectures ne sont pas des écritures : status, archive --dry-run, plan --propose sans --apply, demande sans argument', () => {
    const c = (rest: string[], values: Record<string, unknown> = {}) => ({ rest, values }) as Parameters<typeof writesPlan>[1];
    expect(writesPlan('status', c([]))).toBe(false);
    expect(writesPlan('archive', c([], { 'dry-run': true }))).toBe(false);
    expect(writesPlan('plan', c([], { propose: true }))).toBe(false);
    expect(writesPlan('plan', c([], { propose: true, apply: true }))).toBe(true);
    expect(writesPlan('demande', c([]))).toBe(false);
    expect(writesPlan('show', c(['L1']))).toBe(false);
    for (const a of ECRITURES) expect(writesPlan(a[0]!, c(a.slice(1)))).toBe(true);
  });

  it('une écriture invalide est refusée avant la mise en attente (lot inconnu, drop d un lot clos) : elle ne retiendrait pas les suivantes', () => {
    const dir = project();
    raf(dir, 'drop', 'L3', '--reason', 'plus utile');
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      expect(raf(dir, 'drop', 'L99', '--reason', 'plus utile').code).toBe(2);
      expect(raf(dir, 'title', 'L99', 'x').code).toBe(2);
      expect(raf(dir, 'drop', 'L3', '--reason', 'plus utile').code).toBe(2);
      expect(readPending(dir)).toEqual([]);
    } finally {
      unhold();
    }
  });
});

describe('L893 (2) : sous un cadence run qui ne touche pas le plan, l écriture passe tout de suite', () => {
  const DIRECTES: [string[], RegExp][] = [
    [['review', 'L1', 'conforme'], /verdict: conforme/],
    [['ux', 'L1', 'lisible'], /verdict: lisible/],
    [['done', 'L1'], /status: done/],
    [['drop', 'L2', '--reason', 'plus utile'], /status: dropped/],
    [['note', 'L2', 'une note'], /une note/],
    [['start', 'L2'], /id: L2\n {4}title: Autre lot\n {4}status: doing/],
    [['add', 'Nouveau lot'], /Nouveau lot/],
    [['title', 'L2', 'Nouveau titre'], /Nouveau titre/],
    [['public', 'L2', 'Titre public'], /Titre public/],
    [['estimate', 'L2', '3'], /estimate: 3/],
    [['visible', 'L2', 'on'], /visible: true/],
    [['plan', 'L2', '2026-12-01..2026-12-02'], /2026-12-01/],
  ];
  it.each(DIRECTES.map(([a, m]) => [a.join(' '), a, m] as const))('raf %s écrit le plan, rien en attente, et le dit', (_, argv, attendu) => {
    const dir = project();
    const unhold = runHolding(dir, 'src/autre.ts');
    try {
      const r = raf(dir, ...argv);
      expect(r.code, r.err).toBe(0);
      expect(r.out).not.toMatch(/mis en attente/);
      expect(r.err).toMatch(/tenue par cadence run 1 .*ne touche pas ce que raf \S+ écrit : écrit tout de suite \(L893\)/);
      expect(planText(dir)).toMatch(attendu);
      expect(readPending(dir)).toEqual([]);
    } finally {
      unhold();
    }
  });

  it('un run qui touche le plan dans son worktree retient les écritures du plan, pas celles du registre', () => {
    const dir = project();
    const plan = planText(dir);
    const unhold = runHolding(dir, '.cadence/raf.yaml');
    try {
      expect(raf(dir, 'review', 'L1', 'conforme').out).toMatch(/mis en attente : raf review L1 conforme --vu [0-9a-f]{40}/);
      expect(raf(dir, 'drop', 'L2', '--reason', 'plus utile').out).toMatch(/mis en attente : raf drop L2/);
      expect(planText(dir)).toBe(plan);
      // Le registre est un autre côté : une précision passe, mais seulement si l'attente déjà là (le plan, retenu) peut passer avant elle — ici non.
      expect(raf(dir, 'demande', 'D-1', 'precision', 'ajout').out).toMatch(/mis en attente : raf demande D-1 precision ajout/);
      expect(readPending(dir).map((w) => w.argv[0])).toEqual(['review', 'drop', 'demande']);
      expect(raf(dir, 'attente', 'appliquer').code).toBe(2);
    } finally {
      unhold();
    }
  });

  it('un run qui touche le registre retient raf demande, pas raf done', () => {
    const dir = project();
    const d1 = D1(dir);
    const unhold = runHolding(dir, '.cadence/demandes/D-2.json');
    try {
      expect(raf(dir, 'demande', 'D-1', 'precision', 'ajout').out).toMatch(/mis en attente/);
      expect(D1(dir)).toBe(d1);
      expect(raf(dir, 'done', 'L1').out).toMatch(/mis en attente : raf done L1/);
    } finally {
      unhold();
    }
  });

  it('l attente laissée par une porte passe d abord, dans l ordre, quand le run qui tient ensuite ne touche pas le plan', () => {
    const dir = project();
    const unporte = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    raf(dir, 'review', 'L1', 'conforme');
    unporte();
    const unhold = runHolding(dir, 'src/autre.ts');
    try {
      const r = raf(dir, 'done', 'L1');
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(/1 écriture\(s\) appliquée\(s\)/);
      expect(planText(dir)).toMatch(/verdict: conforme/);
      expect(planText(dir)).toMatch(/status: done/);
      expect(readPending(dir)).toEqual([]);
    } finally {
      unhold();
    }
  });

  it('raf attente appliquer est permis sous un run qui ne touche pas ce que l attente écrit', () => {
    const dir = project();
    const unporte = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    raf(dir, 'drop', 'L2', '--reason', 'plus utile');
    unporte();
    const unhold = runHolding(dir, 'src/autre.ts');
    try {
      const r = raf(dir, 'attente', 'appliquer');
      expect(r.code, r.err).toBe(0);
      expect(planText(dir)).toMatch(/status: dropped/);
    } finally {
      unhold();
    }
  });
});

describe('L893 (3, absorbe L862) : le pre-push compte les raf review en attente', () => {
  it('un sha relu dont la revue est en attente (porte en cours) se pousse ; sans revue, il est refusé', () => {
    const dir = project();
    raf(dir, 'review', 'enable');
    // reviewSince d'aujourd'hui : le commit du lot doit être du même jour pour compter.
    writeFileSync(join(dir, 'code.txt'), 'travail 2');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'feat(L1): suite');
    const head = git(dir, 'rev-parse', 'HEAD').stdout.trim();
    const push = () => {
      const err: string[] = [];
      const code = run(['hook', 'pre-push', 'origin'], { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: () => {}, err: (l) => err.push(l), now: () => new Date('2026-11-29T11:00:00Z'),
        stdin: () => `refs/heads/main ${head} refs/heads/main ${'0'.repeat(40)}\n` }) as number;
      return { code, err: err.join('\n') };
    };
    const refuse = push();
    expect(refuse.code, refuse.err).not.toBe(0);
    expect(refuse.err).toMatch(/push refusé .*L1/);
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      expect(raf(dir, 'review', 'L1', 'conforme').out).toMatch(/mis en attente/);
      const ok = push();
      expect(ok.code, ok.err).toBe(0);
    } finally {
      unhold();
    }
  });
});
