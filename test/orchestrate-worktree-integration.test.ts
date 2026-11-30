import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './orchestrate-harness.js';
import { setup } from './orchestrate-worktree-harness.js';
import { diffFiles } from '../src/orchestrate/lot-diff.js';
import { tempDir } from './helpers.js';

// L279 — C2 : l'intégration d'un lot prêt à la branche du dépôt (R4 à R9, R17, R22 à R25), de bout en bout.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('L673 — le diff du lot ignore l\'arbre modifié du dépôt', () => {
  it('L673 — diffFiles : seuls les fichiers des commits du lot, pas un fichier modifié non commité de la branche du dépôt', () => {
    const { repo } = setup();
    git(repo, 'checkout', '-q', '-b', 'lot');
    writeFileSync(join(repo, 'seal.json'), '{}\n');
    git(repo, 'add', '--', 'seal.json');
    git(repo, 'commit', '-q', '-m', 'feat(L1): scellé');
    git(repo, 'checkout', '-q', 'main');
    appendFileSync(join(repo, 'base.txt'), 'sale\n');
    expect(diffFiles(repo, 'main', 'lot')).toEqual({ files: ['seal.json'], failure: null });
  });
});
