import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { readPlanConfig } from '../src/plan/plan-config.js';
import { Plan } from '../src/plan/plan.js';
import { dueLine, dueDays, recurringByDue } from '../src/plan/recurring.js';
import { schedule } from '../src/plan/schedule.js';
import { commit, gitRepo, tempDir } from './helpers.js';

function raf(dir: string, today: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, {
    cwd: dir,
    env: { RAF_TODAY: today },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => new Date(`${today}T09:30:00`),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const fresh = () => Plan.create(join(tempDir(), '.cadence/raf.yaml'), 'demo');

/** Un lot récurrent refait : `last:` posé à la main sous son titre (raf did est retiré en 3.1.0, L1040). */
function poseLast(file: string, title: string, day: string): void {
  writeFileSync(file, readFileSync(file, 'utf8').replace(`title: ${title}\n`, `title: ${title}\n    last: ${day}\n`));
}

describe('lot récurrent — modèle', () => {
  it('add --every pose la périodicité ; un last: posé à la main est lu', () => {
    const p = fresh();
    p.add('Nettoyer', '2026-09-01', { every: 7 });
    p.save();
    expect(Plan.load(p.path).lot('L1')).toMatchObject({ every: 7, status: 'todo' });
    expect(Plan.load(p.path).lot('L1').last).toBeUndefined();
    poseLast(p.path, 'Nettoyer', '2026-09-10');
    expect(Plan.load(p.path).lot('L1').last).toBe('2026-09-10');
  });

  it('refuse une périodicité invalide', () => {
    const p = fresh();
    expect(() => p.add('A', '2026-09-01', { every: 0 })).toThrow(/périodicité/);
    expect(() => p.add('A', '2026-09-01', { every: 1.5 })).toThrow(/périodicité/);
  });

  it('ignore un every illisible écrit à la main et signale un last mal formé', () => {
    const p = fresh();
    p.add('A', '2026-09-01');
    p.save();
    writeFileSync(p.path, readFileSync(p.path, 'utf8').replace('title: A', 'title: A\n    every: soon\n    last: hier'));
    const lot = Plan.load(p.path).lot('L1');
    expect(lot.every).toBeUndefined();
    expect(lot.problems.join()).toMatch(/last/);
  });
});

describe('échéance', () => {
  const base = { id: 'L1', title: 'x', status: 'todo' as const, every: 7, created: '2026-09-01', notes: [] };
  it('part de last, sinon created ; compte le retard en jours', () => {
    expect(dueDays({ ...base, last: '2026-09-10' } as never, '2026-09-20')).toBe(3);
    expect(dueDays(base as never, '2026-09-08')).toBe(0);
    expect(dueDays(base as never, '2026-09-05')).toBe(-3);
  });
  it('formule le message', () => {
    expect(dueLine({ ...base, last: '2026-09-10' } as never, '2026-09-20')).toBe('dû depuis 3 j');
    expect(dueLine(base as never, '2026-09-08')).toBe('dû aujourd\'hui');
    expect(dueLine(base as never, '2026-09-05')).toBe('prochain dans 3 j');
  });
});

describe('recurringByDue', () => {
  it('ne garde que les lots récurrents ouverts, du plus en retard au moins en retard', () => {
    const mk = (id: string, every: number, status: string) => ({ id, title: id, status, every, created: '2026-09-01', notes: [] }) as never;
    const lots = [mk('A', 30, 'todo'), mk('B', 7, 'doing'), mk('C', 7, 'done')];
    expect(recurringByDue(lots, '2026-09-13').map((l) => l.id)).toEqual(['B', 'A']);
  });
});

describe('raf — lots récurrents', () => {
  it('raf now liste « Récurrent » avec le retard ; dans « À suivre », l\'échu seulement (L1290)', () => {
    const dir = gitRepo();
    raf(dir, '2026-09-01', 'init', '--project', 'demo');
    raf(dir, '2026-09-01', 'add', 'Nettoyer', '--every', '7');
    raf(dir, '2026-09-01', 'add', 'Un lot');
    const now = raf(dir, '2026-09-11', 'now').out;
    expect(now).toMatch(/Récurrent\n\s+L1\s+Nettoyer.*dû depuis 3 j/);
    const suivre = now.split('À suivre')[1].split('Récurrent')[0];
    expect(suivre).toContain('L2');
    expect(suivre).toContain('L1');
    const avant = raf(dir, '2026-09-05', 'now').out;
    expect(avant).toMatch(/Récurrent\n\s+L1\s+Nettoyer.*prochain dans 3 j/);
    const suivreAvant = avant.split('À suivre')[1].split('Récurrent')[0];
    expect(suivreAvant).toContain('L2');
    expect(suivreAvant).not.toContain('L1');
  });

  it('last: posé à la main remet le compteur à zéro ; raf did est retiré (L1040)', () => {
    const dir = gitRepo();
    raf(dir, '2026-09-01', 'init', '--project', 'demo');
    raf(dir, '2026-09-01', 'add', 'Nettoyer', '--every', '7');
    raf(dir, '2026-09-01', 'add', 'Un lot');
    expect(raf(dir, '2026-09-12', 'now').out).toMatch(/L1.*dû depuis 4 j/);
    poseLast(join(dir, '.cadence/raf.yaml'), 'Nettoyer', '2026-09-11');
    expect(raf(dir, '2026-09-12', 'now').out).toMatch(/L1.*prochain dans 6 j/);
    expect(raf(dir, '2026-09-12', 'did', 'L1').code).toBe(2);
    expect(raf(dir, '2026-09-12', 'add', 'x', '--every', 'abc').code).toBe(2);
  });

  it('raf done remet le lot à faire avec last: ; raf drop met fin à la récurrence, plus listé (L1290)', () => {
    const dir = gitRepo();
    raf(dir, '2026-09-01', 'init', '--project', 'demo');
    raf(dir, '2026-09-01', 'add', 'N', '--every', '7');
    expect(raf(dir, '2026-09-02', 'done', 'L1').out.split('\n')[0]).toBe('L1 → todo, passage du 2026-09-02 fait — prochain dans 7 j');
    expect(Plan.load(join(dir, '.cadence/raf.yaml')).lot('L1')).toMatchObject({ status: 'todo', last: '2026-09-02' });
    expect(raf(dir, '2026-09-20', 'now').out).toMatch(/Récurrent\n\s+L1\s+N.*dû depuis 11 j/);
    expect(raf(dir, '2026-09-20', 'drop', 'L1', '--reason', 'plus utile').code).toBe(0);
    expect(raf(dir, '2026-09-20', 'now').out).not.toContain('Récurrent');
  });

  it('session start liste le lot récurrent avec son retard ; proposé seulement échu (L1290)', () => {
    const dir = gitRepo();
    raf(dir, '2026-09-01', 'init', '--project', 'demo');
    raf(dir, '2026-09-01', 'add', 'Nettoyer', '--every', '7');
    const out = raf(dir, '2026-09-11', 'session', 'start', '--since', '2026-09-01').out;
    expect(out).toMatch(/Récurrent[\s\S]*L1\s+Nettoyer — dû depuis 3 j/);
    expect(out.split('Propositions')[1] ?? '').toContain('L1');
    const avant = raf(dir, '2026-09-05', 'session', 'start', '--since', '2026-09-01').out;
    expect(avant).toMatch(/Récurrent[\s\S]*L1\s+Nettoyer — prochain dans 3 j/);
    expect(avant.split('Propositions')[1] ?? '').not.toContain('L1');
  });

  it('session start trie « Récurrent » par retard décroissant', () => {
    const dir = gitRepo();
    raf(dir, '2026-09-01', 'init', '--project', 'demo');
    raf(dir, '2026-09-01', 'add', 'Lointain', '--every', '30');
    raf(dir, '2026-09-01', 'add', 'Retard', '--every', '7');
    const out = raf(dir, '2026-09-13', 'session', 'start', '--since', '2026-09-01').out;
    expect(out.indexOf('Retard — dû depuis 5 j')).toBeGreaterThan(-1);
    expect(out.indexOf('Retard — dû depuis 5 j')).toBeLessThan(out.indexOf('Lointain — prochain dans'));
  });

  it('add --parent --every est refusé (code 2), sans rien écrire', () => {
    const dir = gitRepo();
    raf(dir, '2026-09-01', 'init', '--project', 'demo');
    raf(dir, '2026-09-01', 'add', 'Lot');
    const r = raf(dir, '2026-09-01', 'add', 'sous', '--parent', 'L1', '--every', '7');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--every/);
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    expect(plan.lots()).toHaveLength(1);
    expect(readFileSync(plan.path, 'utf8')).not.toMatch(/every: 7|tasks:/);
  });

  it('post-commit sur un lot récurrent pas échu conseille raf done (L1290), pas raf start ni raf did (retiré) ; la commande marche', () => {
    const dir = gitRepo();
    raf(dir, '2026-09-01', 'init', '--project', 'demo', '--no-hook');
    raf(dir, '2026-09-01', 'add', 'Nettoyer', '--every', '7');
    commit(dir, 'chore(L1): nettoyage', '2026-09-02T10:00:00');
    const { err } = raf(dir, '2026-09-02', 'hook', 'post-commit');
    expect(err).toContain('— refait : raf done L1');
    expect(err).not.toContain('raf start');
    expect(err).not.toContain('raf did');
    expect(raf(dir, '2026-09-02', 'done', 'L1').out.split('\n')[0]).toBe('L1 → todo, passage du 2026-09-02 fait — prochain dans 7 j');
  });

  it('le planning ne place pas les lots récurrents dans la file', () => {
    const p = fresh();
    p.add('N', '2026-09-01', { every: 7 });
    p.add('B', '2026-09-01');
    const bars = schedule(p.lots(), new Map(), '2026-09-08');
    expect(bars.map((b) => b.lot.id)).toEqual(['L2']);
  });
});

describe('lot récurrent — écarts', () => {
  it('un commit citant le lot ne crée aucun écart, ni à todo ni à doing, même une semaine après', () => {
    const dir = gitRepo();
    raf(dir, '2026-09-01', 'init', '--project', 'demo');
    raf(dir, '2026-09-01', 'add', 'Bump deps', '--every', '7');
    commit(dir, 'chore(L1): bump deps', '2026-09-02T10:00:00');
    poseLast(join(dir, '.cadence/raf.yaml'), 'Bump deps', '2026-09-02');
    const todo = raf(dir, '2026-09-30', 'check');
    expect(todo.code).toBe(0);
    expect(todo.out + todo.err).not.toMatch(/L1/);
    raf(dir, '2026-09-02', 'start', 'L1');
    const doing = raf(dir, '2026-09-30', 'check');
    expect(doing.out + doing.err).not.toMatch(/L1/);
    const close = raf(dir, '2026-09-30', 'session', 'close', '--since', '2026-09-20').out;
    expect(close).not.toMatch(/Lots en cours/);
  });
});

describe('lot récurrent — cas limites', () => {
  it('un plan en lecture seule expose every et last, avec leurs correspondances', () => {
    const dir = tempDir();
    const file = join(dir, 'taches.yaml');
    writeFileSync(
      file,
      "taches:\n- id: R1\n  titre: Rotation\n  etat: prevu\n  tous_les: 14\n  fait_le: '2026-09-10T08:00:00+00:00'\n",
    );
    const cfg = join(dir, 'cadence.yaml');
    writeFileSync(
      cfg,
      'plan:\n  path: taches.yaml\n  lots: taches\n  fields: { title: titre, status: etat, every: tous_les, last: fait_le }\n  statuses: { todo: prevu }\n',
    );
    const plan = Plan.load(file, readPlanConfig(cfg)!.settings);
    expect(plan.lot('R1')).toMatchObject({ every: 14, last: '2026-09-10', status: 'todo' });
  });
});
