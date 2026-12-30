import { afterAll, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { option } from '../scripts/eval-plugin.mjs';
import { run } from '../src/cli.js';
import { evalRefusal, readEvalEntries, readEvalRecords, runLotEvals } from '../src/lot-evals.js';
import { gradedByModel } from '../src/lot-evals-base.js';
import { git } from './session-harness.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

// L1309 : un cas noté par un modèle ne refuse un lot que s'il fait moins bien que main au même rejeu. Le 30-12, livrer-sh-sans-bloc a été rouge
// puis vert sans changement (L1130, L1124) et rouge à l'entrée de L1293, dont les deux lignes changées n'ont aucun rapport.
afterAll(cleanupTempDirs);

type Essais = (number | string)[];
const rapport = (essais: Essais) => ({
  suite: { threshold: 1 }, costUsd: 0.2, partial: false,
  cases: [{ name: 'c1', aggregates: { score: essais.reduce<number>((s, e) => s + (typeof e === 'number' ? e : 0), 0) / essais.length },
    arms: { with: essais.map((e) => (typeof e === 'number' ? { score: e, error: null } : { score: 0, error: e })) } }],
});
const reel = (nom: string) => {
  const r = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/eval-l1287', `${nom}.json`), 'utf8')) as ReturnType<typeof rapport>;
  return { ...r, cases: r.cases.map((c) => ({ ...c, name: 'c1' })) };
};

function commit(repo: string, message: string, files: Record<string, string>): string {
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(repo, p, '..'), { recursive: true });
    writeFileSync(join(repo, p), t);
  }
  git(repo, 'add', '--', ...Object.keys(files));
  git(repo, 'commit', '-q', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

/** main : a.md « base », le cas c1 (noté par un modèle, ou par une regex) ; le lot change a.md et la question du cas. */
function depot(type: 'llm' | 'regex' = 'llm') {
  const repo = gitRepo();
  const main = commit(repo, 'chore: base', {
    'cadence.yaml': 'evals:\n  - paths: [a.md]\n    cases: [c1]\n',
    '.gitignore': 'evals/results/\n',
    'evals/c1/prompt.md': 'q ancienne\n',
    'evals/c1/graders/g.md': `---\ntype: ${type}\n---\ncritère\n`,
    'a.md': 'base\n',
  });
  const tete = commit(repo, 'feat(L1): a', { 'a.md': 'lot\n', 'evals/c1/prompt.md': 'q du lot\n' });
  return { repo, main, tete };
}

interface Passage { code: number; premier: unknown; rejeu?: unknown }
/** cadence eval avec un faux run : `lot` pour le dépôt, `base` pour la copie de main (dont le contenu est relevé). */
function jouer(d: ReturnType<typeof depot>, lot: Passage, base?: Passage, commits: string[] = [d.tete]) {
  const out: string[] = [];
  const copies: { cwd: string; a: string; prompt: string }[] = [];
  let appels = 0;
  const code = runLotEvals({ root: d.repo, entries: readEvalEntries(join(d.repo, 'cadence.yaml')), id: 'L1', files: ['a.md'], commits }, {
    now: new Date('2026-12-30T10:00:00Z'),
    out: (l) => out.push(l),
    run: (argv, cwd) => {
      appels++;
      const surBase = cwd !== d.repo;
      if (surBase) copies.push({ cwd, a: readFileSync(join(cwd, 'a.md'), 'utf8'), prompt: readFileSync(join(cwd, 'evals/c1/prompt.md'), 'utf8') });
      const p = surBase ? base! : lot;
      const dir = option(argv, '--output-dir')!;
      const abs = dir.startsWith('/') ? dir : join(cwd, dir);
      mkdirSync(join(abs, 'rejeu/c1'), { recursive: true });
      writeFileSync(join(abs, 'aggregate-result.json'), JSON.stringify(p.premier));
      if (p.rejeu) writeFileSync(join(abs, 'rejeu/c1/aggregate-result.json'), JSON.stringify(p.rejeu));
      return p.code;
    },
  });
  return { code, out: out.join('\n'), copies, appels, registre: readEvalRecords(d.repo) };
}
const vert: Passage = { code: 0, premier: rapport([1, 1, 1]) };
const rouge = (essais: Essais): Passage => ({ code: 1, premier: rapport(essais), rejeu: rapport(essais) });
const reels = (nom: string): Passage => ({ code: 1, premier: reel(`${nom}-premier`), rejeu: reel(`${nom}-rejeu`) });
const refus = (repo: string) => evalRefusal(repo, readEvalEntries(join(repo, 'cadence.yaml')), 'L1', ['a.md']);

describe('un cas noté par un modèle ne refuse un lot que s\'il fait moins bien que main (L1309)', () => {
  it('les rouges réels du 30-12 à un seul essai raté, face à main à 3 sur 3 : vert, pas moins bien que main, inscrit avec les deux chiffres', () => {
    for (const nom of ['l1124-1521', 'l1293-1539', 'l1293-1544']) {
      const d = depot();
      const r = jouer(d, reels(nom), vert);
      expect(r.code, nom).toBe(0);
      expect(r.out).toMatch(/L1 · c1 : vert, pas moins bien que main : 0,83 contre 1,00 — evals\/results\//);
      expect(r.registre[0]).toMatchObject({ code: 0, score: 5 / 6, base: { sha: d.main, score: 1 } });
      expect(refus(d.repo)).toBeNull();
    }
  });

  it('la base est jouée sur le contenu de main avec le cas du lot, puis la copie est retirée', () => {
    const d = depot();
    const r = jouer(d, reels('l1293-1539'), vert);
    expect(r.copies).toHaveLength(1);
    expect(r.copies[0]).toMatchObject({ a: 'base\n', prompt: 'q du lot\n' });
    expect(git(d.repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('le point de départ est le parent du plus ancien commit du lot', () => {
    const d = depot();
    const second = commit(d.repo, 'feat(L1): a, suite', { 'a.md': 'lot 2\n' });
    const r = jouer(d, rouge([0, 0, 0]), vert, [second, d.tete]);
    expect(r.registre[0]!.base!.sha).toBe(d.main);
    expect(r.copies[0]!.a).toBe('base\n');
  });

  it('un vrai recul reste rouge : 0 sur 3 quand main fait 3 sur 3 ; 2 essais de moins aussi (L1130 05 h 59, 1 sur 3)', () => {
    for (const lot of [rouge([0, 0, 0]), reels('l1130-0559')]) {
      const d = depot();
      const r = jouer(d, lot, vert);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/c1 : rouge \(code 1\), moins bien que main : 0,(00|67) contre 1,00/);
      expect(refus(d.repo)).toMatch(/c1 \(rouge au dernier rejeu/);
      expect(r.registre[0]).toMatchObject({ code: 1, base: { score: 1 } });
    }
  });

  it('L1130 05 h 59 face à un main à 2 sur 3 : un seul essai d\'écart, vert', () => {
    expect(jouer(depot(), reels('l1130-0559'), reels('l1124-1521')).code).toBe(0);
  });

  it('main elle-même à 0 : le verdict le dit, il ne passe pas en silence', () => {
    const r = jouer(depot(), rouge([0, 0, 0]), rouge([0, 0, 0]));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/pas moins bien que main : 0,00 contre 0,00 — ATTENTION : main est à 0 sur ce cas, il ne juge rien/);
  });

  it('main non jugeable (connexion) : le lot n\'est ni vert ni rouge', () => {
    const d = depot();
    const r = jouer(d, rouge([0, 0, 0]), { code: 1, premier: rapport(['Not logged in', 'Not logged in', 'Not logged in']) });
    expect(r.code).toBe(3);
    expect(r.out).toContain('c1 : non jugée : main non jugée : Not logged in');
  });

  it('pas de rejeu de main : lot vert, lot non jugé, cas noté par une regex seule, ou commits du lot inconnus', () => {
    expect(jouer(depot(), vert).appels).toBe(1);
    expect(jouer(depot(), { code: 1, premier: rapport(['x', 'x', 'x']) }).appels).toBe(1);
    const regex = jouer(depot('regex'), rouge([0, 0, 0]));
    expect([regex.appels, regex.code]).toEqual([1, 1]);
    const sans = jouer(depot(), rouge([1, 1, 0.5]), undefined, []);
    expect([sans.appels, sans.code]).toEqual([1, 1]);
  });

  it('copie de main impossible : non jugée avec la cause, rien n\'est laissé', () => {
    const d = depot();
    const r = jouer(d, rouge([0, 0, 0]), { code: 1, premier: null });
    expect(r.code).toBe(3);
    expect(r.out).toContain('main non jugée : pas de rapport');
    expect(git(d.repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('de bout en bout : cadence eval L1 retrouve les commits du lot, rejoue main et raf done clôt', () => {
    const repo = gitRepo();
    commit(repo, 'chore: base', {
      'cadence.yaml': 'evals:\n  - paths: [a.md]\n    cases: [c1]\n', '.gitignore': 'evals/results/\n',
      'evals/c1/prompt.md': 'q\n', 'evals/c1/graders/g.md': '---\ntype: llm\n---\nx\n', 'a.md': 'base\n',
    });
    const bin = tempDir();
    writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs'), a = process.argv.slice(2), dir = a[a.indexOf('--output-dir') + 1];
const s = fs.readFileSync('a.md', 'utf8') === 'base\\n' ? 1 : 0.5;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(dir + '/aggregate-result.json', JSON.stringify({ suite: { threshold: 1 }, cases: [{ name: 'c1', aggregates: { score: (2 + s) / 3 },
  arms: { with: [{ score: 1 }, { score: 1 }, { score: s }] } }] }));
process.exit(s === 1 ? 0 : 1);
`);
    chmodSync(join(bin, 'claude'), 0o755);
    const sortie: string[] = [];
    const cadence = (...argv: string[]) => run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-30', PATH: `${bin}:${process.env.PATH}` }, out: (l) => sortie.push(l), err: (l) => sortie.push(l), now: () => new Date('2026-12-30T10:00:00Z') });
    cadence('init', '--project', 'demo');
    cadence('add', 'Lot un');
    cadence('start', 'L1');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'plan: L1');
    commit(repo, 'feat(L1): a', { 'a.md': 'lot\n' });
    expect(cadence('eval', 'L1')).toBe(0);
    expect(sortie.join('\n')).toContain('pas moins bien que main : 0,83 contre 1,00');
    expect(cadence('done', 'L1')).toBe(0);
  });

  it('de bout en bout, non jugée (L1287) : cadence eval sort en 3 et raf done refuse sans dire rouge ni « corriger le lot »', () => {
    const repo = gitRepo();
    commit(repo, 'chore: base', { 'cadence.yaml': 'evals:\n  - paths: [a.md]\n    cases: [c1]\n', '.gitignore': 'evals/results/\n', 'evals/c1/prompt.md': 'q\n', 'a.md': 'base\n' });
    const bin = tempDir();
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 2\n');
    chmodSync(join(bin, 'claude'), 0o755);
    const sortie: string[] = [];
    const cadence = (...argv: string[]) => {
      try {
        return run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-30', PATH: `${bin}:${process.env.PATH}` }, out: (l) => sortie.push(l), err: (l) => sortie.push(l), now: () => new Date('2026-12-30T10:00:00Z') });
      } catch (e) {
        sortie.push((e as Error).message);
        return 2;
      }
    };
    cadence('init', '--project', 'demo');
    cadence('add', 'Lot un');
    cadence('start', 'L1');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'plan: L1');
    commit(repo, 'feat(L1): a', { 'a.md': 'lot\n' });
    expect(cadence('eval', 'L1')).toBe(3);
    sortie.length = 0;
    expect(cadence('done', 'L1')).not.toBe(0);
    expect(sortie.join('\n')).toContain('c1 (non jugée : pas de rapport');
    expect(sortie.join('\n')).not.toMatch(/rouge|corriger le lot/);
  });
});

describe('main rejouée sous une panne du seul juge (L1287, relecture)', () => {
  const panne = { score: 0.5, error: null, graders: [{ name: 'juge', passed: false, explanation: 'grader threw: judge call failed' }] };
  const enPanne: Passage = { code: 1, premier: { suite: { threshold: 1 }, partial: false, cases: [{ name: 'c1', aggregates: { score: 0.5 }, arms: { with: [panne, panne, panne] } }] } };

  it('jamais « vert, pas moins bien » : lot non jugé, et main non jugée quand seul son juge tombe', () => {
    const deux = jouer(depot(), enPanne, enPanne);
    expect([deux.code, deux.appels]).toEqual([3, 1]);
    const main = jouer(depot(), rouge([0, 0, 0]), enPanne);
    expect(main.code).toBe(3);
    expect(main.out).toContain('main non jugée : grader threw: judge call failed');
    expect(main.out).not.toMatch(/pas moins bien/);
  });

  it('un refus à score égal ou supérieur à main dit la part d\'essais réussis', () => {
    const r = jouer(depot(), rouge([0.9, 0.9, 0.9]), { code: 1, premier: rapport([1, 1, 0]), rejeu: rapport([1, 1, 0]) });
    expect(r.out).toContain('moins bien que main : 0,90 contre 0,67 (essais réussis : 0 % contre 67 %)');
  });
});

describe('gradedByModel lit le YAML de l\'en-tête du grader (L1309, relecture)', () => {
  const cas = (texte: string) => {
    const dir = tempDir();
    mkdirSync(join(dir, 'graders'));
    writeFileSync(join(dir, 'graders/g.md'), texte);
    return gradedByModel(dir);
  };
  it.each(['type: llm', 'type: "llm"', "type: 'llm'", 'type: llm # juge', 'type: llm\ndescription: refus : dit la cause', 'type: "baseline"\nd: a : b', 'name: x\ntype: "baseline"', '{ type: llm }'])('jugé par un modèle : %s', (entete) => {
    expect(cas(`---\n${entete}\n---\ncritère\n`)).toBe(true);
    expect(cas(`---\r\n${entete.replace(/\n/g, '\r\n')}\r\n---\r\ncritère\r\n`)).toBe(true);
  });
  it.each(['---\ntype: regex\n---\nx\n', '---\ntype: regex\n---\ntype: llm\n', 'type: llm\n', '---\nnom: "type: llm"\n---\n', '---\ntype: [llm\n---\n', '---\n---\n'])('pas jugé par un modèle : %j', (texte) => {
    expect(cas(texte)).toBe(false);
  });
});
