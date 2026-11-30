import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readOrchestrateConfig } from '../src/config.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L590 (fiche docs/specs/portes-intermediaires-ciblees) : la porte d'une écriture joue les tests liés au diff, la suite complète une fois à l'intégration.

afterEach(cleanupTempDirs);

// Le registre des vagues (CADENCE_HOME) que l'orchestrateur écrit : un dossier à part par test, comme test/orchestrate-worktree-integration.test.ts.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('L590 R2 — orchestrate.testRelated', () => {
  const read = (yaml: string) => {
    const f = join(tempDir(), 'cadence.yaml');
    writeFileSync(f, yaml);
    return readOrchestrateConfig(f);
  };
  it('R2 — testRelated sans {files} : cadence.yaml refusé avec le motif exact', () => {
    expect(() => read('orchestrate:\n  test: "npm test"\n  testRelated: "npm test"\n')).toThrow(/orchestrate\.testRelated : la commande doit contenir \{files\} \(remplacé par les fichiers modifiés du lot\)/);
  });
  it('R2 — testRelated avec orchestrate.test en parties : refusé ; avec une composée : accepté', () => {
    expect(() => read('orchestrate:\n  test:\n    - { dir: a, run: npm test }\n  testRelated: "npm test -- {files}"\n')).toThrow(/testRelated : refusé quand orchestrate\.test est une liste de parties/);
    expect(read('orchestrate:\n  test: "npm run build && npm test"\n  testRelated: "npm test -- {files}"\n').testRelated).toBe('npm test -- {files}');
  });
});
