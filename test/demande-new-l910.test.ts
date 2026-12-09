import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { holdRepo, readPending } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';

// L910 (issue #74 du compte pro, absorbe L831) : raf demande new "texte" [--lot L12] [--precision "…"] ; sur une branche tenue, mise en attente comme
// raf add, validée avant, puis appliquée ET commitée quand le dépôt est rendu ; raf demande D-n lot <id> accepte une entrée ou un lot encore en attente,
// dans l'ordre de la file. Critères tirés de la fiche du lot (vécu : D-1.json non suivi exposé à l'avance rapide), pas du code.

function raf(dir: string, today: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: dir, env: { RAF_TODAY: today }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(`${today}T10:00:00Z`) }) as number;
  } catch (e) {
    return { code: -1, out: out.join('\n'), err: `${err.join('\n')}${(e as Error).message}` };
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const DIR = '.cadence/demandes';
const rawEntry = (dir: string, id: string) => readFileSync(join(dir, DIR, `${id}.json`), 'utf8');
const entry = (dir: string, id: string) => JSON.parse(rawEntry(dir, id)) as Record<string, unknown>;
const ids = (dir: string) => (existsSync(join(dir, DIR)) ? readdirSync(join(dir, DIR)).sort() : []);
const git = (dir: string, ...a: string[]) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' }).stdout.trim();
/** Ce que git voit non commité dans le registre. */
const registryDirt = (dir: string) => git(dir, 'status', '--porcelain', '-uall', '--', DIR);

/** Un dépôt avec son plan et D-1, D-3 écrites à la main (le suivant est D-4), tout commité. */
function project(): string {
  const dir = gitRepo(tempDir());
  raf(dir, '2026-11-25', 'init', '--no-hook');
  mkdirSync(join(dir, DIR), { recursive: true });
  for (const n of [1, 3]) writeFileSync(join(dir, DIR, `D-${n}.json`), `${JSON.stringify({ id: `D-${n}`, texte: `demande ${n}`, date: '2026-11-10', etat: 'ouverte', preuve: null, precisions: [] }, null, 1)}\n`);
  spawnSync('git', ['add', '-A'], { cwd: dir });
  expect(spawnSync('git', ['commit', '-qm', 'chore: registre'], { cwd: dir }).status).toBe(0);
  return dir;
}

describe('L910 : raf demande new --lot --precision sur une branche libre', () => {
  it('crée l entrée avec id, texte mot pour mot, date, ouverte, preuve vide, lots et précisions datées, dans cet ordre de clés', () => {
    const dir = project();
    const r = raf(dir, '2026-11-25', 'demande', 'new', 'la légende suit le style', '--lot', 'L12', '--lot', 'L14', '--lot', 'L12', '--precision', 'vu au tour', '--precision=- en puce');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^Noté D-4 : la légende suit le style \(lots L12, L14\) — \.cadence\/demandes\/D-4\.json créé/);
    const attendu = { id: 'D-4', texte: 'la légende suit le style', date: '2026-11-25', etat: 'ouverte', preuve: null, lots: ['L12', 'L14'],
      precisions: [{ date: '2026-11-25', texte: 'vu au tour' }, { date: '2026-11-25', texte: '- en puce' }] };
    expect(rawEntry(dir, 'D-4')).toBe(`${JSON.stringify(attendu, null, 1)}\n`);
    // Le lot rattaché ensuite s'ajoute aux autres, une seule fois.
    expect(raf(dir, '2026-11-25', 'demande', 'D-4', 'lot', 'L14').out).toMatch(/L14 déjà rattaché/);
  });

  it('un --lot vide ou à plusieurs mots, une --precision vide sont refusés sans rien écrire ; --lot et --precision hors de demande new aussi', () => {
    const dir = project();
    expect(raf(dir, '2026-11-25', 'demande', 'new', 'x', '--lot', 'L1 L2').err).toMatch(/--lot invalide/);
    expect(raf(dir, '2026-11-25', 'demande', 'new', 'x', '--lot', '').err).toMatch(/--lot invalide/);
    expect(raf(dir, '2026-11-25', 'demande', 'new', 'x', '--precision', '  ').err).toMatch(/--precision vide/);
    expect(ids(dir)).toEqual(['D-1.json', 'D-3.json']);
    expect(raf(dir, '2026-11-25', 'add', 'un lot', '--lot', 'L1').err).toMatch(/option inconnue : --lot/);
    expect(raf(dir, '2026-11-25', 'demande', 'D-1', 'precision', 'x', '--precision', 'y').err).toMatch(/option inconnue : --precision/);
    expect(raf(dir, '2026-11-25', 'list').out).not.toMatch(/un lot/);
    expect(entry(dir, 'D-1').precisions).toEqual([]);
  });
});

describe('L910 : sur une branche tenue, mise en attente puis appliquée et commitée', () => {
  it('réserve les numéros, garde --lot et --precision, puis l application crée les entrées et les commite (registre propre)', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      const a = raf(dir, '2026-11-25', 'demande', 'new', 'première', '--lot', 'L12', '--precision=--tiret gardé');
      expect(a.code).toBe(0);
      expect(a.out).toMatch(/^Noté D-4 : première — mis en attente/);
      expect(raf(dir, '2026-11-25', 'demande', 'new', 'seconde').out).toMatch(/^Noté D-5 : seconde — mis en attente/);
      expect(readPending(dir).map((w) => w.argv)).toEqual([
        ['demande', 'new', '--id', 'D-4', '--jour', '2026-11-25', '--lot=L12', '--precision=--tiret gardé', '--', 'première'],
        ['demande', 'new', '--id', 'D-5', '--jour', '2026-11-25', '--', 'seconde'],
      ]);
      // Rien n'est écrit pendant que la branche est tenue.
      expect(ids(dir)).toEqual(['D-1.json', 'D-3.json']);
    } finally {
      unhold();
    }
    const head = git(dir, 'rev-parse', 'HEAD');
    const ok = raf(dir, '2026-11-26', 'attente', 'appliquer');
    expect(ok.code).toBe(0);
    // L894 : une écriture jouée, un commit.
    expect(ok.out).toMatch(/registre des demandes commité \w+ : D-4\n.*registre des demandes commité \w+ : D-5/s);
    expect(entry(dir, 'D-4')).toEqual({ id: 'D-4', texte: 'première', date: '2026-11-25', etat: 'ouverte', preuve: null, lots: ['L12'], precisions: [{ date: '2026-11-25', texte: '--tiret gardé' }] });
    expect(entry(dir, 'D-5')).toEqual({ id: 'D-5', texte: 'seconde', date: '2026-11-25', etat: 'ouverte', preuve: null, precisions: [] });
    expect(registryDirt(dir)).toBe('');
    expect(git(dir, 'log', '--reverse', '--format=%s', `${head}..HEAD`).split('\n')).toEqual([
      'plan: D-4 registre des demandes écrit depuis le plan en attente', 'plan: D-5 registre des demandes écrit depuis le plan en attente']);
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD')).toBe(`${DIR}/D-5.json`);
  });

  it('une écriture invalide est refusée avant la mise en attente : rien n est ajouté à la file', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'porte');
    try {
      expect(raf(dir, '2026-11-25', 'demande', 'new', 'x', '--lot', 'L1 L2').err).toMatch(/--lot invalide/);
      expect(raf(dir, '2026-11-25', 'demande', 'new', 'x', '--precision', '').err).toMatch(/--precision vide/);
      expect(raf(dir, '2026-11-25', 'demande', 'new', '').err).toMatch(/texte vide/);
      expect(readPending(dir)).toEqual([]);
    } finally {
      unhold();
    }
  });

  it('raf demande D-n lot <id> accepte un lot encore en attente : la file garde l ordre, le lot existe quand le rattachement est joué', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'porte');
    try {
      expect(raf(dir, '2026-11-25', 'add', 'Lot de la demande').out).toMatch(/mis en attente : raf add Lot de la demande/);
      expect(raf(dir, '2026-11-25', 'demande', 'D-1', 'lot', 'L1').code).toBe(0);
      expect(raf(dir, '2026-11-25', 'demande', 'new', 'neuve', '--lot', 'L1').code).toBe(0);
      expect(readPending(dir).map((w) => w.argv[0])).toEqual(['add', 'demande', 'demande']);
    } finally {
      unhold();
    }
    const ok = raf(dir, '2026-11-25', 'attente', 'appliquer');
    expect(ok.code).toBe(0);
    expect(raf(dir, '2026-11-25', 'list').out).toMatch(/L1\b.*Lot de la demande/);
    expect(entry(dir, 'D-1').lots).toEqual(['L1']);
    expect(entry(dir, 'D-4').lots).toEqual(['L1']);
    expect(ok.out).toMatch(/plan commité \w+ : plan: L1 ajouté\n.*registre des demandes commité \w+ : D-1\n.*registre des demandes commité \w+ : D-4/s);
    expect(registryDirt(dir)).toBe('');
  });

  it('une entrée que le lead avait déjà modifiée sans la commiter n est pas emportée : écrite, et la ligne le dit', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'porte');
    try {
      expect(raf(dir, '2026-11-25', 'demande', 'D-1', 'precision', 'depuis l attente').code).toBe(0);
      expect(raf(dir, '2026-11-25', 'demande', 'new', 'neuve').code).toBe(0);
    } finally {
      unhold();
    }
    // Le lead retouche D-1 à la main pendant ce temps (sans commiter).
    writeFileSync(join(dir, DIR, 'D-1.json'), rawEntry(dir, 'D-1').replace('"preuve": null', '"preuve": "à la main"'));
    const ok = raf(dir, '2026-11-25', 'attente', 'appliquer');
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/registre : \.cadence\/demandes\/D-1\.json avait déjà des modifications non commitées : écrit, à commiter avec elles/);
    expect(ok.out).toMatch(/registre des demandes commité \w+ : D-4$/m);
    expect(entry(dir, 'D-1')).toMatchObject({ preuve: 'à la main', precisions: [{ texte: 'depuis l attente' }] });
    expect(registryDirt(dir)).toBe(`M ${DIR}/D-1.json`);
  });

  it('un commit refusé par le hook du projet est dit, l application réussit et l entrée reste à commiter', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'porte');
    try {
      expect(raf(dir, '2026-11-25', 'demande', 'new', 'neuve').code).toBe(0);
    } finally {
      unhold();
    }
    const hooks = join(dir, '.git', 'hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'commit-msg'), '#!/bin/sh\necho "type plan refusé" >&2\nexit 1\n', { mode: 0o755 });
    const ok = raf(dir, '2026-11-25', 'attente', 'appliquer');
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/registre des demandes non commité \(type plan refusé\) : \.cadence\/demandes\/D-4\.json à commiter/);
    expect(entry(dir, 'D-4').texte).toBe('neuve');
    expect(registryDirt(dir)).toBe(`?? ${DIR}/D-4.json`);
  });
  // L961 : le cas ci-dessus n'a qu'une écriture ; quand d'autres la suivent, le commit refusé du registre arrête l'application là (attente-commit.ts).
  it('un commit du registre refusé arrête l application : l entrée jouée reste à commiter, les écritures suivantes restent en attente', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'porte');
    try {
      expect(raf(dir, '2026-11-25', 'demande', 'new', 'refusée au commit').code).toBe(0);
      expect(raf(dir, '2026-11-25', 'add', 'Lot d après').code).toBe(0);
      expect(raf(dir, '2026-11-25', 'demande', 'new', 'ensuite').code).toBe(0);
    } finally {
      unhold();
    }
    const hooks = join(dir, '.git', 'hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'commit-msg'), '#!/bin/sh\nif grep -q "D-4 " "$1"; then echo "D-4 refusée" >&2; exit 1; fi\n', { mode: 0o755 });
    const head = git(dir, 'rev-parse', 'HEAD');
    const r = raf(dir, '2026-11-25', 'attente', 'appliquer');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/registre des demandes non commité \(D-4 refusée\) : \.cadence\/demandes\/D-4\.json à commiter/);
    expect(r.out).toMatch(/1 écriture\(s\) appliquée\(s\), 2 restée\(s\) en attente \(registre des demandes non commité après raf demande new --id D-4 .*refusée au commit\)/);
    expect(r.out).not.toMatch(/plan commité|D-5/);
    // Rien n'est commité ; l'entrée jouée reste dans l'arbre, les suivantes ne sont pas jouées et restent en attente, dans l'ordre.
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(entry(dir, 'D-4').texte).toBe('refusée au commit');
    expect(registryDirt(dir)).toBe(`?? ${DIR}/D-4.json`);
    expect(ids(dir)).toEqual(['D-1.json', 'D-3.json', 'D-4.json']);
    expect(raf(dir, '2026-11-25', 'list').out).not.toMatch(/Lot d après/);
    expect(readPending(dir).map((w) => w.argv)).toEqual([
      ['add', 'Lot d après'], ['demande', 'new', '--id', 'D-5', '--jour', '2026-11-25', '--', 'ensuite']]);
    // Le hook levé, l'application reprend où elle s'était arrêtée.
    writeFileSync(join(hooks, 'commit-msg'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const ok = raf(dir, '2026-11-25', 'attente', 'appliquer');
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/plan commité \w+ : plan: L1 ajouté\n.*registre des demandes commité \w+ : D-5/s);
    expect(readPending(dir)).toEqual([]);
    expect(registryDirt(dir)).toBe(`?? ${DIR}/D-4.json`);
  });
});
