import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readOrchestrateConfig } from '../src/config.js';
import { testGateMissing } from '../src/testgate.js';

import { changedFiles } from '../src/git.js';
import { gitRepo, tempDir } from './helpers.js';
import { commitFile, git } from './orchestrate-harness.js';
import { docText } from './docs-text.js';

const GATE = { code: ['*.ts'], tests: ['*.spec.ts'], except: [] as string[], threshold: 1 };

describe('porte « code modifié sans test » (L287)', () => {
  it('R1 — du code touché sans aucun fichier de test : la porte rend les fichiers de code', () => {
    expect(testGateMissing(GATE, new Set(['b.ts', 'a.ts', 'notes.md']))).toEqual(['a.ts', 'b.ts']);
  });

  it('R2 — un fichier de test touché lève la porte', () => {
    expect(testGateMissing(GATE, new Set(['a.ts', 'a.spec.ts']))).toEqual([]);
  });

  it('R3 — un fichier de test n\'est jamais du code, même quand il correspond aux motifs de code', () => {
    expect(testGateMissing(GATE, new Set(['a.spec.ts']))).toEqual([]);
  });

  it('R4 — les exceptions écartent des fichiers de code (types, config, migrations…)', () => {
    expect(testGateMissing({ ...GATE, except: ['types.ts'] }, new Set(['types.ts']))).toEqual([]);
    expect(testGateMissing({ ...GATE, except: ['types.ts'] }, new Set(['types.ts', 'a.ts']))).toEqual(['a.ts']);
  });

  it('R5 — le seuil : sous le nombre de fichiers de code déclaré, la porte ne joue pas', () => {
    const gate = { ...GATE, threshold: 3 };
    expect(testGateMissing(gate, new Set(['a.ts', 'b.ts']))).toEqual([]);
    expect(testGateMissing(gate, new Set(['a.ts', 'b.ts', 'c.ts']))).toEqual(['a.ts', 'b.ts', 'c.ts']);
  });

  it('R6 — cadence.yaml : orchestrate.testGate se lit avec ses défauts, absent ou false = pas de porte', () => {
    const dir = tempDir();
    const file = join(dir, 'cadence.yaml');
    expect(readOrchestrateConfig(file).testGate).toBeUndefined();
    writeFileSync(file, 'orchestrate:\n  testGate: false\n');
    expect(readOrchestrateConfig(file).testGate).toBeUndefined();
    writeFileSync(file, 'orchestrate:\n  testGate:\n    code: [src/**]\n');
    const g = readOrchestrateConfig(file).testGate!;
    expect(g.code).toEqual(['src/**']);
    expect(g.threshold).toBe(1);
    expect(g.except).toEqual([]);
    expect(g.tests).toContain('**/*.test.*');
    writeFileSync(file, 'orchestrate:\n  testGate:\n    code: [src/**]\n    tests: [spec/**]\n    except: [src/types/**]\n    threshold: 2\n');
    expect(readOrchestrateConfig(file).testGate).toEqual({ code: ['src/**'], tests: ['spec/**'], except: ['src/types/**'], threshold: 2 });
  });

  it('R7 — cadence.yaml : testGate invalide est refusé avec le nom de la clé', () => {
    const dir = tempDir();
    const file = join(dir, 'cadence.yaml');
    for (const [yaml, mot] of [
      ['testGate: true', 'testGate'],
      ['testGate: {}', 'testGate.code'],
      ['testGate: { code: [] }', 'testGate.code'],
      ['testGate: { code: [a], threshold: 0 }', 'testGate.threshold'],
      ['testGate: { code: [a], threshold: 1.5 }', 'testGate.threshold'],
      ['testGate: { code: [a], except: [""] }', 'testGate.except'],
      ['testGate: { code: [a], nope: 1 }', 'testGate.nope'],
    ] as const) {
      writeFileSync(file, `orchestrate:\n  ${yaml}\n`);
      expect(() => readOrchestrateConfig(file), yaml).toThrow(mot);
    }
  });

  it('R16b — changedFiles écarte les fichiers supprimés à la demande, les garde sinon (docs.sync les veut)', () => {
    const dir = gitRepo();
    commitFile(dir, 'old.ts', 'init');
    commitFile(dir, 'keep.ts', 'init2');
    git(dir, 'rm', '-q', 'old.ts');
    writeFileSync(join(dir, 'keep.ts'), 'x\n');
    git(dir, 'commit', '-q', '-am', 'rm');
    const sha = git(dir, 'rev-parse', 'HEAD');
    expect(changedFiles(dir, sha).sort()).toEqual(['keep.ts', 'old.ts']);
    expect(changedFiles(dir, sha, { withoutDeleted: true })).toEqual(['keep.ts']);
  });

  it('R12 — les pages orchestrate et le README décrivent la porte et sa clé', () => {
    const doc = docText();
    expect(doc).toContain('testGate');
    expect(doc).toMatch(/code changed without a test/);
  });
});
