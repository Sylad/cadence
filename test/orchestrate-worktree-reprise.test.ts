import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { cadenceHome } from '../src/orchestrate/registry.js';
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
