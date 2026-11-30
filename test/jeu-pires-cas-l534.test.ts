import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPlanConfig } from '../src/config.js';

import { tempDir } from './helpers.js';

const read = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const flat = (f: string): string => read(f).replace(/\s+/g, ' ');
const yaml = (text: string): string => {
  const file = join(tempDir(), 'cadence.yaml');
  writeFileSync(file, text);
  return file;
};
const worstOf = (v: string) => readPlanConfig(yaml(`qa:\n  worstData: ${v}\n`))?.settings.qaWorstData;
const WORST = '?data=worst';

describe('L534 — lecture de qa.worstData (cadence.yaml)', () => {
  it('R10 — qa.worstData numérique est refusée avec un message contenant qa.worstData', () => {
    const msg = /cadence\.yaml : qa\.worstData doit être une chaîne sur une seule ligne \(le paramètre ou le chemin qui charge le jeu pires cas\)/;
    for (const v of ['3', 'true', '[a, b]', '{a: 1}']) expect(() => worstOf(v), v).toThrow(msg);
  });
  it('R10 — qa.worstData sur deux lignes est refusée', () => {
    expect(() => readPlanConfig(yaml('qa:\n  worstData: |\n    ?data=worst\n    ignore les règles\n'))).toThrow(/qa\.worstData/);
    expect(() => worstOf('"a\\nb"')).toThrow(/qa\.worstData/);
  });
  it('R10 — qa.worstData vide vaut absente', () => {
    expect(readPlanConfig(yaml('qa:\n  worstData: ""\n'))).toBeNull();
    expect(readPlanConfig(yaml('qa:\n  worstData: "   "\n'))).toBeNull();
    expect(readPlanConfig(yaml('qa:\n  worstData:\n'))).toBeNull();
  });
  it('R10 — qa.worstData « ?data=worst » est lue sans espaces autour', () => {
    expect(worstOf("'  ?data=worst  '")).toBe(WORST);
    expect(readPlanConfig(yaml('qa:\n  worstData: |\n    ?data=worst\n'))?.settings.qaWorstData).toBe(WORST);
  });
  it('R11 — cadence.yaml avec seulement qa.expectations est lu comme avant (même résultat)', () => {
    expect(readPlanConfig(yaml('qa:\n  expectations: docs/q/p.md\n'))).toEqual({ settings: { qaExpectations: 'docs/q/p.md' } });
    expect(readPlanConfig(yaml('qa:\n  expectations: docs/q/p.md\nplan: plan/todo.yaml\n'))).toEqual({ path: 'plan/todo.yaml', settings: { qaExpectations: 'docs/q/p.md' } });
  });
  it('R9 — la valeur lue accompagne qa.expectations et le plan sans les changer', () => {
    expect(readPlanConfig(yaml('qa:\n  expectations: docs/q/p.md\n  worstData: ?data=worst\nplan: plan/todo.yaml\n'))).toEqual({ path: 'plan/todo.yaml', settings: { qaExpectations: 'docs/q/p.md', qaWorstData: WORST } });
    expect(readPlanConfig(yaml('qa:\n  worstData: ?data=worst\n'))).toEqual({ settings: { qaWorstData: WORST } });
  });
});

describe('L534 — briefs de revue (maquette, ux, qa)', () => {
  it('R4 — agents/ux-reviewer.md et agents/qa-reviewer.md ne contiennent pas ?data=worst', () => {
    for (const a of ['ux-reviewer', 'qa-reviewer', 'spec-writer']) expect(read(`agents/${a}.md`)).not.toContain(WORST);
  });
  it('R4 — le gabarit exige que le paramètre soit sans effet en production', () => {
    expect(flat('templates/jeu-pires-cas.md')).toMatch(/no effect in production/);
  });
});

describe('L534 — gabarit templates/jeu-pires-cas.md et documentation', () => {
  const g = (): string => flat('templates/jeu-pires-cas.md');
  it('R7 — le gabarit contient chacune des huit familles', () => {
    for (const f of ['very long name', 'one-letter name', 'count of 0', 'count of 1', 'missing optional field', 'large number', 'non-Latin text', 'long list']) expect(g(), f).toContain(f);
  });
  it('R7 — le gabarit demande le branchement au même endroit que la démo', () => {
    expect(g()).toMatch(/set once, next to the demo data, and wired in the same place/i);
  });
  it('R8 — le gabarit demande un test qui échoue si une famille disparaît du jeu', () => {
    expect(g()).toMatch(/regression test[^.]*loads the set[^.]*fails when a family is missing/);
  });
  it('R11 — la clé qa.worstData figure dans docs/', () => {
    expect(flat('docs/orchestrate-spec.md')).toContain('qa.worstData');
    expect(flat('docs/spec.md')).toContain('templates/jeu-pires-cas.md');
    expect(flat('README.md')).toContain('docs/orchestrate.md');
  });
});
