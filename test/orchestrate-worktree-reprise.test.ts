import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cadenceHome } from '../src/orchestrate/registry.js';
import { waveReadsIntegrate, waveReadsReplay } from '../src/orchestrate/snapshot.js';
import { lotTreeDir } from '../src/orchestrate/worktree.js';
import { setup } from './orchestrate-worktree-harness.js';
import { tempDir } from './helpers.js';

// L301 — suite de la revue L279 : chemin de reprise d'un lot rendu hors intégration, worktree hors du dépôt, intégration après l'arrêt de l'application UX, lecteurs d'instantané.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('R2 — le worktree d\'une vague lancée à la racine du dépôt est hors du dépôt', () => {
  it('R2 — lotTreeDir : vague dans le dépôt → sous le dossier des worktrees de cadence ; vague hors du dépôt → sous la vague', () => {
    const { repo, parent } = setup();
    const inside = join(repo, '.cadence', 'runs', 'w1');
    mkdirSync(inside, { recursive: true });
    const dir = lotTreeDir(inside, 'a', 'L1', repo);
    expect(dir.startsWith(join(cadenceHome(), 'worktrees'))).toBe(true);
    expect(dir.endsWith(join('a--L1'))).toBe(true);
    expect(dir).not.toBe(lotTreeDir(join(repo, '.cadence', 'runs', 'w2'), 'a', 'L1', repo)); // deux vagues, deux dossiers
    const outside = join(parent, '.cadence', 'runs', 'w1');
    expect(lotTreeDir(outside, 'a', 'L1', repo)).toBe(join(outside, 'worktrees', 'a--L1'));
  });
});

describe('R4 — l\'instantané de la vague connaît --integrate et --replay', () => {
  const snapshot = (command: string | null): string => {
    const dir = tempDir();
    mkdirSync(join(dir, 'tool', 'bin'), { recursive: true });
    writeFileSync(join(dir, 'tool', 'bin', 'cadence.js'), '');
    if (command !== null) {
      mkdirSync(join(dir, 'tool', 'dist', 'orchestrate'), { recursive: true });
      writeFileSync(join(dir, 'tool', 'dist', 'orchestrate', 'command.js'), command);
    }
    return dir;
  };
  it('R4 — sans instantané : on suppose que oui (rien à relire)', () => {
    const dir = tempDir();
    expect(waveReadsIntegrate(dir)).toBe(true);
    expect(waveReadsReplay(dir)).toBe(true);
  });
  it('R4 — un instantané dont command.js porte --integrate (abandonCommits) et --replay : oui', () => {
    const dir = snapshot("a.abandonCommits = true; if (t === '--replay') {}");
    expect(waveReadsIntegrate(dir)).toBe(true);
    expect(waveReadsReplay(dir)).toBe(true);
  });
  it('R4 — un instantané d\'avant --replay : --integrate oui, --replay non ; d\'avant L279 : ni l\'un ni l\'autre', () => {
    const avantReplay = snapshot('a.abandonCommits = true;');
    expect(waveReadsIntegrate(avantReplay)).toBe(true);
    expect(waveReadsReplay(avantReplay)).toBe(false);
    const avantL279 = snapshot('// ancien');
    expect(waveReadsIntegrate(avantL279)).toBe(false);
    expect(waveReadsReplay(avantL279)).toBe(false);
  });
  it('R4 — un instantané sans command.js illisible : non', () => {
    const dir = snapshot(null);
    expect(waveReadsIntegrate(dir)).toBe(false);
    expect(waveReadsReplay(dir)).toBe(false);
  });
});
