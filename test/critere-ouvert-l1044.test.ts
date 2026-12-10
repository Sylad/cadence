// L1044 : un lot à critère ouvert porte une liste finie de cas (`cas:`) avant le code, et un lot ne couvre qu'un outil — `raf start` le dit.
// Un `it` par cas d'acceptation du lot.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { gitRepo } from './helpers.js';

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-10' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-10T09:30:00') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un plan d'un lot L1 dont l'entrée reçoit en plus les lignes YAML données (indentées sous le lot). */
function planAvec(title: string, extra: string[] = []): string {
  const dir = gitRepo();
  raf(dir, 'init', '--project', 'demo');
  raf(dir, 'add', 'x');
  const file = join(dir, '.cadence/raf.yaml');
  const yaml = readFileSync(file, 'utf8').replace(/title: x\n/, `title: ${JSON.stringify(title)}\n${extra.map((l) => `    ${l}\n`).join('')}`);
  writeFileSync(file, yaml);
  return dir;
}

describe('L1044 — critère ouvert au raf start', () => {
  it('C1 : marqueur dans le titre sans cas: → avis sur stderr, le lot démarre quand même', () => {
    const dir = planAvec('Golden master : jamais un faux zéro sur les commandes');
    const r = raf(dir, 'start', 'L1');
    expect(r.code).toBe(0);
    expect(r.out).toBe('L1 → doing');
    expect(r.err).toMatch(/^raf: L1 : critère ouvert \(« jamais un faux »\) sans liste finie de cas d'acceptation — écrire la clé cas: du lot/);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toContain('status: doing');
  });

  it('C2 : marqueur dans le goal ou une note, sans casse ni apostrophe typographique, est lu aussi', () => {
    expect(raf(planAvec('Golden', ['goal: "Tout Changement de sortie est vu"']), 'start', 'L1').err).toMatch(/« tout changement »/);
    expect(raf(planAvec('Golden', ['notes:', '  - { date: 2026-12-03, text: "chaque  commande documentée" }']), 'start', 'L1').err).toMatch(/« chaque commande »/);
  });

  it('C3 : le même lot avec une liste finie de cas → aucun avis, et raf show liste les cas', () => {
    const dir = planAvec('cadence release : jamais un faux zéro', ['cas: ["aucun fragment : refus", "un Fixed : patch"]']);
    const r = raf(dir, 'start', 'L1');
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    const show = raf(dir, 'show', 'L1').out;
    expect(show).toContain('cas 1 : aucun fragment : refus');
    expect(show).toContain('cas 2 : un Fixed : patch');
  });

  it('C4 : critère ouvert sur plusieurs outils → avis « couper un lot par outil », même avec des cas', () => {
    const dir = planAvec('Tout changement de cadence run et de cadence release est vu', ['cas: ["raf start sans cas : avis"]']);
    const r = raf(dir, 'start', 'L1');
    expect(r.err).toBe('raf: L1 : critère ouvert sur plusieurs outils (cadence run, cadence release, raf start) — couper un lot par outil (docs/raf.md#open-criterion-a-finite-list-of-cases-l1044)');
  });

  it('C5 : un outil seul, cité deux fois, n\'est pas « plusieurs outils »', () => {
    const r = raf(planAvec('Tout changement de cadence run', ['cas: ["cadence run sans pièce : refus"]']), 'start', 'L1');
    expect(r.err).toBe('');
  });

  it('C6 : lot sans marqueur → aucun avis, même sans cas: et avec plusieurs outils', () => {
    expect(raf(planAvec('cadence run et cadence release : le niveau suit le CHANGELOG'), 'start', 'L1').err).toBe('');
  });

  it('C7 : sous-lot (L1/t1) → aucun avis', () => {
    const dir = planAvec('Tout changement est vu');
    raf(dir, 'add', 'étape', '--parent', 'L1');
    expect(raf(dir, 'start', 'L1/t1').err).toBe('');
  });

  it('C8 : cas: mal formé → problème de raf check, la clé est ignorée (avis de lot sans cas)', () => {
    for (const bad of ['cas: "un seul texte"', 'cas: []', 'cas: ["ok", ""]', 'cas: [1, 2]']) {
      const dir = planAvec('Tout changement est vu', [bad]);
      const check = raf(dir, 'check');
      expect(check.code, bad).toBe(1);
      expect(check.out + check.err, bad).toMatch(/cas : une liste de cas d'acceptation attendue/);
      expect(raf(dir, 'start', 'L1').err, bad).toMatch(/sans liste finie de cas/);
    }
  });

  it('C9 : raf done et raf drop ne disent rien du critère', () => {
    const dir = planAvec('Tout changement est vu');
    expect(raf(dir, 'drop', 'L1').err).toBe('');
  });
});
