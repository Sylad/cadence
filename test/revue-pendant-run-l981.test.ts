import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { HELD_DIR, readPending } from '../src/repo/repo-held.js';
import { processStart } from '../src/proc.js';
import { gitRepo, tempDir } from './helpers.js';

// L981 (vécu 01-12 matin) : L966, L967, L972 revus conformes, porte verte, mais le push du lead refusé « sans verdict » tant qu'un cadence run tenait
// main. Une revue tapée pendant le run du lot, avant qu'il s'intègre, figeait `--vu` sur main, où les commits du lot n'étaient pas encore (`--vu aucun`) ;
// le rebase de l'intégration recopiait ensuite ces commits sous d'autres sha. Le verdict rendu ne couvrait rien : push refusé, raf done aussi, verdicts
// « reposés après rebase » à la main (L973, L977). Pendant une porte, le code relu est déjà sur main : c'est pourquoi L893 le comptait là.

const NOW = () => new Date('2026-11-29T11:00:00Z');
function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: (l) => out.push(l), err: (l) => err.push(l), now: NOW, stdin: () => '' }) as number;
  } catch (e) {
    return { code: -1, out: out.join('\n'), err: `${err.join('\n')}${(e as Error).message}` };
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const sha = (cwd: string, ref = 'HEAD') => git(cwd, 'rev-parse', ref).stdout.trim();

/** Le hook pre-push du lead, pour `local` poussé sur main (distant inconnu ici : tout ce qu'aucune réf du distant n'a). */
function push(dir: string, local: string) {
  const err: string[] = [];
  const code = run(['hook', 'pre-push', 'origin'], { cwd: dir, env: { RAF_TODAY: '2026-11-29' }, out: () => {}, err: (l) => err.push(l), now: NOW,
    stdin: () => `refs/heads/main ${local} refs/heads/main ${'0'.repeat(40)}\n` }) as number;
  return { code, err: err.join('\n') };
}

/**
 * Un dépôt où la revue est exigée, L1 démarré, et un cadence run de L1 qui tient main : son worktree porte le commit du lot (pas encore sur main) et
 * touche le plan (une écriture de raf y est donc mise en attente). Rend le dossier, le worktree et la fonction qui rend main.
 */
function runOfL1(): { dir: string; wt: string; release: () => void } {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  raf(dir, 'add', 'Lot du run');
  raf(dir, 'start', 'L1');
  raf(dir, 'review', 'enable');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  const wt = join(tempDir(), 'wt');
  expect(git(dir, 'worktree', 'add', '-q', '-b', 'cadence/run-1', wt, 'HEAD').status).toBe(0);
  writeFileSync(join(wt, 'code.txt'), 'travail du run\n');
  git(wt, 'add', '-A');
  git(wt, 'commit', '-qm', 'feat(L1): travail du run');
  writeFileSync(join(wt, '.cadence/raf.yaml'), `${readFileSync(join(wt, '.cadence/raf.yaml'), 'utf8')}# touché par le run\n`);
  const held = join(dir, '.git', 'cadence', HELD_DIR);
  mkdirSync(held, { recursive: true });
  const file = join(held, `run-${process.pid}.json`);
  writeFileSync(file, JSON.stringify({ pid: process.pid, start: processStart(process.pid), kind: 'run', label: 'cadence run 1', branch: 'main', since: '2026-11-29T10:30:00Z', worktree: wt }));
  return { dir, wt, release: () => spawnSync('rm', ['-f', file]) };
}

/** L'intégration du run : main a bougé (un commit du lead), le run se rebase dessus puis main avance en avance rapide. */
function integrate(dir: string, wt: string): void {
  writeFileSync(join(dir, 'autre.txt'), 'commit du lead pendant le run\n');
  git(dir, 'add', 'autre.txt');
  git(dir, 'commit', '-qm', 'docs: commit du lead pendant le run');
  git(wt, 'checkout', '--', '.cadence/raf.yaml');
  expect(git(wt, 'rebase', '-q', 'main').status).toBe(0);
  expect(git(dir, 'merge', '-q', '--ff-only', 'cadence/run-1').status).toBe(0);
}

describe('L981 : une revue tapée pendant le run du lot, avant son intégration, compte au push', () => {
  it('mise en attente, elle fige le commit relu sur la branche du run ; après le rebase de l intégration, le push de main passe', () => {
    const { dir, wt, release } = runOfL1();
    const relu = sha(wt);
    try {
      expect(raf(dir, 'review', 'L1', 'conforme').out).toMatch(new RegExp(`mis en attente : raf review L1 conforme --vu ${relu}`));
      integrate(dir, wt);
      expect(sha(dir)).not.toBe(relu);
      const ok = push(dir, sha(dir));
      expect(ok.code, ok.err).toBe(0);
    } finally {
      release();
    }
  });

  it('appliquée, la revue couvre la copie rebasée : raf done passe, et le push aussi', () => {
    const { dir, wt, release } = runOfL1();
    raf(dir, 'review', 'L1', 'conforme');
    integrate(dir, wt);
    release();
    const applied = raf(dir, 'attente', 'appliquer');
    expect(applied.code, applied.err).toBe(0);
    expect(readPending(dir)).toEqual([]);
    const done = raf(dir, 'done', 'L1');
    expect(done.code, `${done.out}\n${done.err}`).toBe(0);
    const ok = push(dir, sha(dir));
    expect(ok.code, ok.err).toBe(0);
  });

  it('un commit du lot fait après la revue reste à relire : le push est refusé et nomme ce commit seul', () => {
    const { dir, wt, release } = runOfL1();
    try {
      raf(dir, 'review', 'L1', 'conforme');
      writeFileSync(join(wt, 'code.txt'), 'suite après la revue\n');
      git(wt, 'commit', '-qam', 'fix(L1): suite après la revue');
      const suite = sha(wt);
      integrate(dir, wt);
      const refus = push(dir, sha(dir));
      expect(refus.code).not.toBe(0);
      expect(refus.err).toMatch(/push refusé .*L1 \(([0-9a-f]{7})\)/);
      expect(refus.err).toContain(sha(dir).slice(0, 7));
      expect(sha(dir)).not.toBe(suite);
    } finally {
      release();
    }
  });

  it('un commit rebasé dont le contenu a changé (conflit résolu autrement) n est pas la copie du commit relu : refusé', () => {
    const { dir, wt, release } = runOfL1();
    try {
      raf(dir, 'review', 'L1', 'conforme');
      integrate(dir, wt);
      // Réécrit le commit intégré avec un autre contenu : même sujet, autre diff.
      writeFileSync(join(dir, 'code.txt'), 'autre contenu\n');
      git(dir, 'commit', '-q', '--amend', '-a', '--no-edit');
      const refus = push(dir, sha(dir));
      expect(refus.code).not.toBe(0);
      expect(refus.err).toMatch(/push refusé .*L1/);
    } finally {
      release();
    }
  });
});

describe('L981 : le pre-push lit chaque revue en attente, et dit celle qu il ne peut pas compter', () => {
  it('une option tapée avant la commande ne cache plus la revue ; une revue sans --vu est dite, pas ignorée en silence', () => {
    const { dir, wt, release } = runOfL1();
    try {
      integrate(dir, wt);
      const pending = join(dir, '.cadence/plan-en-attente.yaml');
      writeFileSync(pending, `- date: 2026-11-29T11:00:00.000Z\n  tenu: cadence run 1\n  argv: [--verbose, review, L1, conforme, --vu, ${sha(dir)}]\n`);
      const ok = push(dir, sha(dir));
      expect(ok.code, ok.err).toBe(0);
      writeFileSync(pending, '- date: 2026-11-29T11:00:00.000Z\n  tenu: cadence run 1\n  argv: [review, L1, conforme]\n');
      const refus = push(dir, sha(dir));
      expect(refus.code).not.toBe(0);
      expect(refus.err).toMatch(/revue en attente non comptée au push : raf review L1 conforme — sans lot ou sans --vu/);
      expect(refus.err).toMatch(/push refusé .*L1/);
    } finally {
      release();
    }
  });
});

// Revue r1 : les trous que la revue a mesurés (copie jugée sur son seul dernier commit, « non conforme » en attente qui ouvre le push, attente abîmée,
// commit du lot fait sur main pendant le run).
/** Ajoute au run de L1 un second commit (un autre fichier) : le premier commit du lot n'est plus le dernier. */
function secondCommit(wt: string): void {
  writeFileSync(join(wt, 'b.txt'), 'second commit du run\n');
  git(wt, 'add', 'b.txt');
  git(wt, 'commit', '-qm', 'feat(L1): second commit du run');
}

/** L'intégration avec un conflit sur le PREMIER commit du lot (code.txt créé des deux côtés), résolu en y ajoutant du code que la revue n'a pas lu. */
function integrateWithConflict(dir: string, wt: string): void {
  writeFileSync(join(dir, 'code.txt'), 'version du lead\n');
  git(dir, 'add', 'code.txt');
  git(dir, 'commit', '-qm', 'docs: le lead crée code.txt pendant le run');
  git(wt, 'checkout', '--', '.cadence/raf.yaml');
  expect(git(wt, 'rebase', '-q', 'main').status).not.toBe(0);
  writeFileSync(join(wt, 'code.txt'), 'travail du run\nCODE NON RELU\n');
  git(wt, 'add', 'code.txt');
  expect(spawnSync('git', ['rebase', '--continue'], { cwd: wt, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).status).toBe(0);
  expect(git(dir, 'merge', '-q', '--ff-only', 'cadence/run-1').status).toBe(0);
}

const pendingFile = (dir: string) => join(dir, '.cadence/plan-en-attente.yaml');

describe('L981 r1 : chaque commit du lot rebasé doit être la copie d un commit relu', () => {
  it('conflit résolu dans le 1er de 2 commits : le push est refusé et nomme ce commit, raf done aussi', () => {
    const { dir, wt, release } = runOfL1();
    secondCommit(wt);
    raf(dir, 'review', 'L1', 'conforme');
    integrateWithConflict(dir, wt);
    const premier = git(dir, 'log', '--format=%H', '-n1', '--grep', 'travail du run').stdout.trim();
    const second = sha(dir);
    try {
      const refus = push(dir, second);
      expect(refus.code).not.toBe(0);
      expect(refus.err).toMatch(new RegExp(`push refusé .*L1 \\(${premier.slice(0, 7)}\\)`));
      expect(refus.err).not.toContain(second.slice(0, 7) + ',');
    } finally {
      release();
    }
    expect(raf(dir, 'attente', 'appliquer').code).toBe(0);
    expect(raf(dir, 'done', 'L1').code).not.toBe(0);
  });

  it('sans conflit, les 2 commits rebasés sont couverts : push et raf done passent', () => {
    const { dir, wt, release } = runOfL1();
    secondCommit(wt);
    raf(dir, 'review', 'L1', 'conforme');
    integrate(dir, wt);
    try {
      const ok = push(dir, sha(dir));
      expect(ok.code, ok.err).toBe(0);
    } finally {
      release();
    }
    expect(raf(dir, 'attente', 'appliquer').code).toBe(0);
    const done = raf(dir, 'done', 'L1');
    expect(done.code, `${done.out}\n${done.err}`).toBe(0);
  });

  it('un fix(L1) commité sur main pendant le run n est pas relu : push et raf done refusés', () => {
    const { dir, wt, release } = runOfL1();
    raf(dir, 'review', 'L1', 'conforme');
    writeFileSync(join(dir, 'main.txt'), 'fait sur main\n');
    git(dir, 'add', 'main.txt');
    git(dir, 'commit', '-qm', 'fix(L1): fait sur main pendant le run');
    const surMain = sha(dir);
    integrate(dir, wt);
    try {
      const refus = push(dir, sha(dir));
      expect(refus.code).not.toBe(0);
      expect(refus.err).toMatch(new RegExp(`push refusé .*L1 \\(${surMain.slice(0, 7)}\\)`));
    } finally {
      release();
    }
    expect(raf(dir, 'attente', 'appliquer').code).toBe(0);
    expect(raf(dir, 'done', 'L1').code).not.toBe(0);
  });
});

describe('L981 r1 : un verdict non conforme ne couvre rien au push', () => {
  it('en attente pendant le run, puis noté : le push est refusé et le dit', () => {
    const { dir, wt, release } = runOfL1();
    raf(dir, 'review', 'L1', 'non conforme: 1 bloquant');
    integrate(dir, wt);
    try {
      const refus = push(dir, sha(dir));
      expect(refus.code).not.toBe(0);
      expect(refus.err).toMatch(/push refusé .*L1 \([0-9a-f]{7} ; relu non conforme\)/);
    } finally {
      release();
    }
    expect(raf(dir, 'attente', 'appliquer').code).toBe(0);
    expect(push(dir, sha(dir)).code).not.toBe(0);
  });

  it('en attente pendant une porte (--vu = tête) : non conforme refusé, conforme accepté', () => {
    const { dir, wt, release } = runOfL1();
    try {
      integrate(dir, wt);
      const at = (verdict: string) => writeFileSync(pendingFile(dir), `- date: 2026-11-29T11:00:00.000Z\n  tenu: cadence verify --gate\n  argv: [review, L1, "${verdict}", --vu, ${sha(dir)}]\n`);
      at('non conforme: 2 majeurs');
      expect(push(dir, sha(dir)).code).not.toBe(0);
      at('conforme');
      const ok = push(dir, sha(dir));
      expect(ok.code, ok.err).toBe(0);
    } finally {
      release();
    }
  });
});

describe('L981 r1 : une attente abîmée ferme la garde', () => {
  it('argv en chaîne, ou fichier illisible : le push est refusé, avec une ligne qui le dit', () => {
    const { dir, wt, release } = runOfL1();
    try {
      integrate(dir, wt);
      writeFileSync(pendingFile(dir), `- date: 2026-11-29T11:00:00.000Z\n  tenu: cadence run 1\n  argv: review L1 conforme --vu ${sha(dir)}\n`);
      const chaine = push(dir, sha(dir));
      expect(chaine.code).not.toBe(0);
      expect(chaine.err).toMatch(/revue en attente non comptée au push : argv illisible/);
      expect(chaine.err).toMatch(/push refusé .*L1/);
      writeFileSync(pendingFile(dir), `- date: 2026-11-29T11:00:00.000Z\n  argv: [review, L1, conforme, --vu, ${sha(dir)}\n  : : [\n`);
      const illisible = push(dir, sha(dir));
      expect(illisible.code).not.toBe(0);
      expect(illisible.err).toMatch(/écritures en attente illisibles/);
      expect(illisible.err).toMatch(/push refusé .*L1/);
    } finally {
      release();
    }
  });
});
