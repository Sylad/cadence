import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readOrchestrateConfig } from '../src/config.js';
import { recordedGate } from '../src/gate-record.js';
import { RunStore, type LotState } from '../src/orchestrate/state.js';
import { git } from './orchestrate-harness.js';
import { cleanupTempDirs, tempDir } from './helpers.js';
import { etatDeLot } from './montage-sans-vague.js';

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

describe('L590 R11 — verify --gate ne reprend jamais une porte ciblée', () => {
  it('R11 — porte ciblée verte : verify --gate rejoue la suite', () => {
    const repo = tempDir();
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'user.name', 'T');
    writeFileSync(join(repo, 'f.txt'), 'x\n');
    git(repo, 'add', '--', 'f.txt');
    git(repo, 'commit', '-q', '-m', 'init');
    const sha = git(repo, 'rev-parse', 'HEAD');
    const launch = tempDir();
    const record = (runs: NonNullable<LotState['checks']>['runs']) => {
      const s = RunStore.reserve(launch, '2026-10-28-0830')!;
      s.writeWave({ created: '2026-10-28T08:30:00.000Z', lots: ['p:L9'] } as never);
      s.writeLot({ ...etatDeLot({ project: 'p', repo, lot: 'L9', title: 't', visible: false, small: false, model: 'sonnet' as never, readOnlyPlan: false }), status: 'ready', checks: { head: sha, tree: git(repo, 'rev-parse', `${sha}^{tree}`), runs } });
    };
    // une porte ciblée dont la commande serait par hasard celle de la porte : jamais reprise
    record([{ label: 'tests', command: 'npm test', code: 0, portee: 'ciblee' }]);
    expect(recordedGate([launch], repo, sha, [{ name: 'test', cmd: 'npm test' }])).toHaveProperty('reason');
    record([{ label: 'tests', command: 'npm test', code: 0 }]);
    expect(recordedGate([launch], repo, sha, [{ name: 'test', cmd: 'npm test' }])).toHaveProperty('found');
  });
});
