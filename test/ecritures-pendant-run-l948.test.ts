import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { COMMAND_TABLES, run } from '../src/cli.js';
import { writesPlan } from '../src/cli/attente-commands.js';
import { HELD_DIR, holdRepo, readPending } from '../src/repo/repo-held.js';
import { processStart } from '../src/proc.js';
import { activeLock, REPO_LOCK } from '../src/porte/lock.js';
import { sharedStateDir } from '../src/session/state.js';
import { PLAN_LEGACY } from '../src/plan/plan-config.js';
import { gitRepo, tempDir } from './helpers.js';

// L948 : le 29-11 à 11 h 33, 34 raf drop du tri D-48 ont été écrits et commités sur main pendant le run de L943, alors que raf add et raf demande
// allaient dans le plan en attente. L893 a mis drop (et todo, status, title…) sous la règle commune ; ce fichier garde la règle pour chaque commande
// du lot, sous un run qui touche le plan (le cas qui retient), et range toute commande de cadence : une commande qui écrit le plan sans passer par
// l'attente ne peut plus s'ajouter en silence. Il couvre aussi les deux qui y échappaient encore : cadence local start et raf migrate.

async function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  try {
    const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-29T11:00:00Z'), stdin: () => '' });
    return { code, out: out.join('\n'), err: err.join('\n') };
  } catch (e) {
    return { code: -1, out: out.join('\n'), err: `${err.join('\n')}${(e as Error).message}` };
  }
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const planText = (dir: string) => readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');

/** L1 doing avec un commit, L2 et L3 todo, L4 local (todo), L5 doing sans commit, une demande D-1 ; tout commité. */
async function project(states = false): Promise<string> {
  const dir = gitRepo(tempDir());
  if (states) writeFileSync(join(dir, 'cadence.yaml'), 'plan:\n  states: { a_faire: todo, code: doing, termine: done, abandonne: dropped }\n  doneState: termine\n');
  await raf(dir, 'init', '--no-hook');
  await raf(dir, 'add', 'Lot intégré');
  await raf(dir, 'add', 'Autre lot');
  await raf(dir, 'add', 'Troisième lot');
  await raf(dir, 'add', 'Lot du lead', '--local');
  await raf(dir, 'add', 'Lot démarré sans commit');
  await raf(dir, 'start', 'L1');
  await raf(dir, 'start', 'L5');
  mkdirSync(join(dir, '.cadence/demandes'), { recursive: true });
  writeFileSync(join(dir, '.cadence/demandes/D-1.json'), `${JSON.stringify({ id: 'D-1', texte: 'Le texte', date: '2026-11-20', etat: 'ouverte', preuve: '' }, null, 1)}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  writeFileSync(join(dir, 'code.txt'), 'travail');
  git(dir, 'add', 'code.txt');
  git(dir, 'commit', '-qm', 'feat(L1): travail');
  return dir;
}

/** Un cadence run qui tient main ; son worktree change les fichiers `touche` (commités). Rend la fonction qui le libère. */
function runHolding(dir: string, ...touche: string[]): () => void {
  const wt = join(tempDir(), 'wt');
  expect(git(dir, 'worktree', 'add', '-q', '-b', 'cadence/run-1', wt, 'HEAD').status).toBe(0);
  for (const f of touche) {
    mkdirSync(join(wt, f, '..'), { recursive: true });
    writeFileSync(join(wt, f), 'du run\n');
  }
  git(wt, 'add', '-A');
  git(wt, 'commit', '-qm', 'feat(L3): run');
  const held = join(dir, '.git', 'cadence', HELD_DIR);
  mkdirSync(held, { recursive: true });
  const file = join(held, `run-${process.pid}.json`);
  writeFileSync(file, JSON.stringify({ pid: process.pid, start: processStart(process.pid), kind: 'run', label: 'cadence run 1', branch: 'main', since: '2026-11-29T10:30:00Z', worktree: wt }));
  return () => spawnSync('rm', ['-f', file]);
}

/** Les commandes que nomme L948, chacune avec une écriture : la même règle que raf add et raf demande. */
const L948: string[][] = [
  ['add', 'Nouveau lot'],
  ['demande', 'D-1', 'precision', 'une précision'],
  ['drop', 'L2', '--reason', 'tri D-48'],
  ['todo', 'L5'],
  ['note', 'L2', 'une note'],
  ['status', 'L2', 'code'],
  ['review', 'L1', 'conforme'],
  ['ux', 'L1', 'lisible'],
  ['start', 'L2'],
  ['done', 'L1'],
  ['title', 'L2', 'Nouveau titre'],
];

describe('L948 (1) : sous un run qui touche le plan et le registre, chaque écriture de raf va dans le plan en attente', () => {
  it.each(L948.map((a) => [a.join(' '), a]))('raf %s : mis en attente, ni le plan ni le registre ne bougent, rien n est commité', async (_, argv) => {
    const dir = await project(argv[0] === 'status');
    const plan = planText(dir), d1 = readFileSync(join(dir, '.cadence/demandes/D-1.json'), 'utf8');
    const head = git(dir, 'rev-parse', 'HEAD').stdout;
    // Le run touche le plan et le registre : une écriture de l'un comme de l'autre est retenue.
    const unhold = runHolding(dir, '.cadence/raf.yaml', '.cadence/demandes/D-2.json');
    try {
      const r = await raf(dir, ...argv);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(new RegExp(`mis en attente : raf ${argv[0]}`));
      expect(planText(dir)).toBe(plan);
      expect(readFileSync(join(dir, '.cadence/demandes/D-1.json'), 'utf8')).toBe(d1);
      expect(git(dir, 'rev-parse', 'HEAD').stdout).toBe(head);
      expect(readPending(dir).map((w) => w.argv[0])).toEqual([argv[0]]);
    } finally {
      unhold();
    }
  });

  it('le tri du 29-11 : plusieurs drop d affilée sous le run vont tous dans l attente, dans l ordre, puis sont joués quand le run rend le dépôt', async () => {
    const dir = await project();
    const plan = planText(dir);
    const unhold = runHolding(dir, '.cadence/raf.yaml');
    try {
      for (const id of ['L2', 'L3']) expect((await raf(dir, 'drop', id, '--reason', 'tri D-48')).out).toMatch(/mis en attente : raf drop/);
      expect(planText(dir)).toBe(plan);
      expect(readPending(dir).map((w) => w.argv.slice(0, 2))).toEqual([['drop', 'L2'], ['drop', 'L3']]);
    } finally {
      unhold();
    }
    const r = await raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(planText(dir).match(/status: dropped/g)).toHaveLength(2);
    expect(readPending(dir)).toEqual([]);
  });
});

const lockOf = (dir: string) => activeLock(join(sharedStateDir(dir), REPO_LOCK));

describe('L948 (2) : cadence local start suit la même règle (il passait le lot à doing dans le plan tenu)', () => {
  it('porte dans l arbre principal : le dépôt est verrouillé pour la tâche locale, le start du lot va dans le plan en attente', async () => {
    const dir = await project();
    // Une tâche locale veut un dépôt sans autre lot en cours.
    await raf(dir, 'done', 'L1');
    await raf(dir, 'todo', 'L5');
    git(dir, 'commit', '-qam', 'chore: plan');
    const plan = planText(dir);
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      const r = await raf(dir, 'local', 'start', 'L4');
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(/mis en attente : raf start L4/);
      expect(planText(dir)).toBe(plan);
      expect(readPending(dir).map((w) => w.argv)).toEqual([['start', 'L4']]);
      expect(lockOf(dir)?.wave).toBe('local:L4');
    } finally {
      unhold();
    }
    expect((await raf(dir, 'attente', 'appliquer')).code).toBe(0);
    expect(planText(dir)).toMatch(/id: L4\n {4}title: Lot du lead\n {4}status: doing/);
  });

  it('sous un run qui ne touche pas le plan : le lot passe à doing tout de suite, rien en attente', async () => {
    const dir = await project();
    // Une tâche locale veut un dépôt sans autre lot en cours.
    await raf(dir, 'done', 'L1');
    await raf(dir, 'todo', 'L5');
    git(dir, 'commit', '-qam', 'chore: plan');
    const unhold = runHolding(dir, 'src/autre.ts');
    try {
      const r = await raf(dir, 'local', 'start', 'L4');
      expect(r.code, r.err).toBe(0);
      expect(r.out).not.toMatch(/mis en attente/);
      expect(planText(dir)).toMatch(/id: L4\n {4}title: Lot du lead\n {4}status: doing/);
      expect(readPending(dir)).toEqual([]);
    } finally {
      unhold();
    }
  });
});

describe('L948 (3) : raf migrate est refusé sur une branche tenue (il déplace le plan, ce qui ne se rejoue pas à blanc)', () => {
  it('ancien emplacement du plan, porte en cours : refus qui nomme le programme, rien n est déplacé', async () => {
    const dir = gitRepo(tempDir());
    await raf(dir, 'init', '--no-hook');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'chore: plan');
    mkdirSync(join(dir, PLAN_LEGACY, '..'), { recursive: true });
    git(dir, 'mv', '.cadence/raf.yaml', PLAN_LEGACY);
    git(dir, 'commit', '-qm', 'chore: ancien plan');
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      const r = await raf(dir, 'migrate');
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/migrate refusé : la branche main est tenue par cadence verify --gate abc1234/);
      expect(existsSync(join(dir, PLAN_LEGACY))).toBe(true);
      expect(existsSync(join(dir, '.cadence/raf.yaml'))).toBe(false);
      // --dry-run n'écrit rien : il reste permis.
      expect((await raf(dir, 'migrate', '--dry-run')).code).toBe(0);
    } finally {
      unhold();
    }
  });
});

/**
 * Chaque commande de cadence est rangée : celles qui écrivent le plan ou le registre passent par writesPlan (la mise en attente), les autres disent
 * par quel chemin elles évitent d'écrire un plan tenu ou pourquoi elles ne l'écrivent pas. Une commande ajoutée sans être rangée fait échouer ce test.
 */
const RANGEES: Record<string, string> = {
  // écrivent le plan ou le registre : writesPlan les met en attente (vérifié plus bas)
  add: 'attente', note: 'attente', start: 'attente', done: 'attente', drop: 'attente', todo: 'attente', title: 'attente',
  uses: 'attente', move: 'attente', public: 'attente', apres: 'attente', screen: 'attente', estimate: 'attente', visible: 'attente', maquette: 'attente', ignore: 'attente',
  'docs-ok': 'attente', review: 'attente', ux: 'attente', demande: 'attente', status: 'attente', archive: 'attente', plan: 'attente', spec: 'attente',
  // écrivent le plan par leur propre chemin
  local: 'start mis en attente (L948, testé plus haut)',
  deliver: 'delivered: et article à rafraîchir mis en attente (revue L893 r1, r2)',
  verify: 'mêmes effets que deliver (deliveredEffects)',
  attente: 'joue l attente, refusé tant qu elle est retenue',
  migrate: 'refusé sur une branche tenue (L948, testé plus haut)',
  hook: 'le pre-commit refuse un commit sur une branche tenue avant tout démarrage automatique',
  config: 'config set commite cadence.yaml et le plan : le pre-commit le refuse sur une branche tenue, tout est restauré',
  init: 'crée un plan là où il n y en a pas',
  import: 'écrit un plan natif dans --out, jamais le plan du projet sans --force',
  release: 'écrit les fichiers de version, pas le plan',
  inquisition: 'lecture du plan ; écrit son registre (inquisition.registre) sous verrou, jamais le plan ; sur un dépôt tenu le registre est écrit sans commit (commitRefusal, L1363)',
  docs: 'docs confirm écrit .cadence/docs-release.yaml sans commit, jamais le plan ni le registre (L1364)',
  // n'écrivent ni le plan ni le registre
  lead: 'lecture', suivant: 'lecture', projets: 'lecture (L1118)', corrections: 'lecture', perf: 'lecture', inspect: 'lecture', cost: 'lecture', ref: 'lecture du plan',
  'claude-hook': 'lecture', session: 'notes de session, pas le plan', commits: 'lecture', show: 'lecture', list: 'lecture', export: 'lecture',
  events: 'lecture', now: 'lecture', check: 'lecture', gantt: 'lecture', eval: 'lecture du plan', skills: 'dossier .claude',
  relecture: 'lecture du plan ; journal des relectures dans CADENCE_HOME (L1059)',
  moteur: 'refusé dans une session de run ; état et journal dans CADENCE_HOME (L1081), lancements par les commandes de moteur:',
  news: 'Nouveautés, pas le plan', porte: 'cadence orchestrate tient lui-même le dépôt',
};

describe('L948 (4) : aucune commande n échappe à la règle sans être nommée', () => {
  it('chaque commande de cadence est rangée, et celles rangées « attente » passent par writesPlan', () => {
    const nonRangees = COMMAND_TABLES.filter((k) => !Object.hasOwn(RANGEES, k));
    expect(nonRangees, 'commande(s) à ranger dans RANGEES : écrit-elle le plan ? alors writesPlan, ou un chemin à elle').toEqual([]);
    const c = (rest: string[]) => ({ rest, values: {} }) as Parameters<typeof writesPlan>[1];
    const ecriture: Record<string, string[]> = { status: ['L1', 'code'], spec: ['L1', 'on'], demande: ['D-1', 'precision', 'x'] };
    for (const [k, v] of Object.entries(RANGEES)) if (v === 'attente') expect(writesPlan(k, c(ecriture[k] ?? ['L1'])), k).toBe(true);
    // local et migrate ne passent pas par writesPlan : leur écriture est différée ou refusée par leur propre chemin.
    expect(writesPlan('local', c(['start', 'L1']))).toBe(false);
  });
});
