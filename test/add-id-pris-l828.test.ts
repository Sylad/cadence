import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { holdRepo, readPending } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';

// L828 (vécu 24-11 avatar : L75 demandé, L76 créé, message de commit à amender) : raf add ne donne jamais un autre id que celui demandé
// sans le dire. --id déjà pris : refusé en nommant le prochain id libre ; un raf add mis en attente annonce l'id prévu, et l'application dit
// en tête de sa sortie l'id créé quand ce n'est pas celui annoncé.

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-24' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-24T10:00:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (dir: string, ...a: string[]) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' }).stdout.trim();
const ids = (dir: string) => Plan.load(join(dir, '.cadence/raf.yaml')).lots().map((l) => l.id);

/** Un plan de deux lots (L1, L2), tout commité ; `yaml` : le cadence.yaml. */
function project(yaml = ''): string {
  const dir = gitRepo(tempDir());
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  raf(dir, 'init', '--no-hook');
  raf(dir, 'add', 'Un');
  raf(dir, 'add', 'Deux');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  return dir;
}
const PATTERN = "plan:\n  idPattern: '[A-Z]+-?\\d+'\n";

describe('L828 : raf add --id <id pris> est refusé avec le prochain id libre', () => {
  it('avec plan.idPattern : refus qui nomme L3, rien n est ajouté', () => {
    const dir = project(PATTERN);
    const before = readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
    const r = raf(dir, 'add', 'Trois', '--id', 'L1');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/identifiant déjà pris : L1 — prochain id libre : L3 \(raf add sans --id le donne\) ; rien n'est ajouté/);
    expect(r.out).toBe('');
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toBe(before);
    // Un id libre du motif passe tel quel, sans renumérotation.
    expect(raf(dir, 'add', 'Trois', '--id', 'L75').out).toBe('L75');
    expect(ids(dir)).toEqual(['L1', 'L2', 'L75']);
  });

  it('un id archivé compte comme pris : le prochain libre passe au-delà', () => {
    const dir = project(PATTERN);
    expect(raf(dir, 'add', 'Libre', '--id', 'L9').code).toBe(0);
    expect(raf(dir, 'add', 'Encore', '--id', 'L9').err).toMatch(/déjà pris : L9 — prochain id libre : L10/);
  });

  it('sans plan.idPattern : --id <préfixe><n> est refusé en disant s il est pris et le prochain id libre', () => {
    const dir = project();
    const pris = raf(dir, 'add', 'Trois', '--id', 'L2');
    expect(pris.code).toBe(2);
    expect(pris.err).toMatch(/--id exige plan\.idPattern.* — L2 est déjà pris, prochain id libre : L3/);
    expect(raf(dir, 'add', 'Trois', '--id', 'L3').err).toMatch(/--id exige plan\.idPattern.* — prochain id libre : L3 \(raf add sans --id le donne\)/);
    expect(raf(dir, 'add', 'Trois', '--id', 'AB-1').err).not.toMatch(/prochain id/);
    expect(ids(dir)).toEqual(['L1', 'L2']);
  });
});

describe('L828 : raf add mis en attente annonce l id prévu, l application dit un id différent', () => {
  it('--id pris sur une branche tenue : refusé avant la mise en attente, avec le prochain id libre', () => {
    const dir = project(PATTERN);
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      const r = raf(dir, 'add', 'Trois', '--id', 'L2');
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/déjà pris : L2 — prochain id libre : L3.*refusé avant la mise en attente/);
    } finally {
      unhold();
    }
    expect(readPending(dir)).toEqual([]);
  });

  it('l add mis en attente annonce L3 ; un add joué avant le prend : l application le dit en tête de la sortie de l add', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    let annonce;
    try {
      annonce = raf(dir, 'add', 'Le lot du lead');
    } finally {
      unhold();
    }
    expect(annonce.code, annonce.err).toBe(0);
    expect(annonce.out).toMatch(/^mis en attente : raf add Le lot du lead/);
    expect(annonce.out).toMatch(/^ {2}id prévu : L3, attribué à l'application/m);
    expect(readPending(dir).map((w) => w.prevu)).toEqual(['L3']);
    // Une écriture glissée avant lui (un autre add) prend L3.
    const pending = readFileSync(join(dir, '.cadence/plan-en-attente.yaml'), 'utf8');
    writeFileSync(join(dir, '.cadence/plan-en-attente.yaml'), pending.replace(/^- /m, "- date: '2026-11-24T09:59:00.000Z'\n  tenu: porte\n  argv: [add, Un autre]\n- "));
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    const lines = r.out.split('\n');
    const warn = lines.findIndex((l) => l.startsWith('⚠ raf add : L4 créé, et non L3 annoncé'));
    expect(warn, r.out).toBeGreaterThan(-1);
    expect(lines[warn + 1]).toBe('L4');
    expect(ids(dir)).toEqual(['L1', 'L2', 'L3', 'L4']);
  });

  it('l id annoncé est celui créé : pas d avertissement', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      expect(raf(dir, 'add', 'Seul').out).toMatch(/id prévu : L3/);
    } finally {
      unhold();
    }
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    expect(r.out).not.toMatch(/⚠/);
    expect(r.out).toMatch(/^L3$/m);
  });
});
