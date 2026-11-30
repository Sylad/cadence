import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { declaredFor } from '../src/resources.js';
import { deducedResources, lotDiff } from '../src/orchestrate/lot-diff.js';
import { lotBranch, prepareTree } from '../src/orchestrate/worktree.js';
import { gitRepo, tempDir } from './helpers.js';

// L558 — ressources par chemins : le diff d'un lot (R6, R12) et les ressources qu'il déduit pour la file (R5, R7) et la ligne des lots prêts libres (R5, A3).

const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const TABLE = 'resources:\n  cycle-ts:\n    paths: [src/orchestrate/cycle.ts, src/orchestrate/cycle/]\n  banc: {}\n  docs: { paths: [docs/] }\n';
const WAVE = '2026-11-04-0900';

/** Un dépôt sous un parent qui déclare la table, avec un premier commit ; rend le dépôt et une fonction qui crée la branche de lot `L<n>` (worktree) et commite `files` dessus. */
function repoWithTable(yaml = TABLE) {
  const parent = tempDir();
  const repo = gitRepo(parent);
  writeFileSync(join(parent, 'cadence.yaml'), yaml);
  writeFileSync(join(repo, 'base.txt'), 'base\n');
  git(repo, 'add', '--', 'base.txt');
  git(repo, 'commit', '-q', '-m', 'chore: base');
  const branchOf = (lot: string, project = 'a') => lotBranch(WAVE, project, lot);
  const tree = (lot: string, files: string[] = [], project = 'a') => {
    const dir = join(parent, 'wt', `${project}--${lot}`);
    const made = prepareTree({ repo, dir, branch: branchOf(lot, project), base: 'main', lot: `${project}:${lot}` });
    expect(made.ok).toBe(true);
    for (const f of files) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), `${Math.random()}\n`);
      git(dir, 'add', '--', f);
      git(dir, 'commit', '-q', '-m', `feat(${lot}): ${f}`);
    }
    return { dir, branch: branchOf(lot, project) };
  };
  return { parent, repo, tree, branchOf };
}

describe('R6 — le diff d\'un lot : les fichiers de ses commits depuis sa base', () => {
  it('R6 — deux commits : les fichiers des deux sont dans le diff', () => {
    const { repo, tree } = repoWithTable();
    const { branch } = tree('L1', ['src/orchestrate/cycle.ts', 'docs/x.md']);
    expect(lotDiff(repo, branch)).toEqual({ files: ['docs/x.md', 'src/orchestrate/cycle.ts'], failure: null });
  });

  it('R6 — renommage de cycle.ts : l\'ancien et le nouveau chemin comptent', () => {
    const { repo, tree } = repoWithTable();
    // le fichier existe sur main avant la branche
    mkdirSync(join(repo, 'src/orchestrate'), { recursive: true });
    writeFileSync(join(repo, 'src/orchestrate/cycle.ts'), 'un contenu assez long pour que git voie un renommage\n');
    git(repo, 'add', '--', 'src/orchestrate/cycle.ts');
    git(repo, 'commit', '-q', '-m', 'chore: cycle');
    const { dir, branch } = tree('L1');
    git(dir, 'mv', 'src/orchestrate/cycle.ts', 'src/orchestrate/cycle2.ts');
    git(dir, 'commit', '-q', '-m', 'feat(L1): renommage');
    expect(lotDiff(repo, branch).files).toEqual(['src/orchestrate/cycle.ts', 'src/orchestrate/cycle2.ts']);
  });

  it('R6 — fichier modifié non commité : absent du diff', () => {
    const { repo, tree } = repoWithTable();
    const { dir, branch } = tree('L1', ['docs/x.md']);
    writeFileSync(join(dir, 'base.txt'), 'modifié\n');
    mkdirSync(join(dir, 'src/orchestrate'), { recursive: true });
    writeFileSync(join(dir, 'src/orchestrate/cycle.ts'), 'neuf\n');
    expect(lotDiff(repo, branch).files).toEqual(['docs/x.md']);
  });

  it('R6 — branche supprimée ou sans cadence-base : diff vide, aucune erreur', () => {
    const { repo, tree, branchOf } = repoWithTable();
    expect(lotDiff(repo, branchOf('L9'))).toEqual({ files: [], failure: null });
    const { dir, branch } = tree('L1', ['docs/x.md']);
    git(repo, 'config', '--local', '--unset', `branch.${branch}.cadence-base`);
    expect(lotDiff(repo, branch)).toEqual({ files: [], failure: null });
    git(repo, 'worktree', 'remove', '--force', dir);
    git(repo, 'branch', '-D', branch);
    expect(lotDiff(repo, branch)).toEqual({ files: [], failure: null });
  });

  it('R6 — lot sans commit : diff vide', () => {
    const { repo, tree } = repoWithTable();
    expect(lotDiff(repo, tree('L1').branch)).toEqual({ files: [], failure: null });
  });
});

describe('R12 — un échec de git en lisant le diff rend un diff vide, avec sa cause', () => {
  it('R12 — branche de base notée dans cadence-base supprimée : resourceLock rend les uses: seuls, sans exception', () => {
    const { repo, tree } = repoWithTable();
    const { branch } = tree('L1', ['src/orchestrate/cycle.ts']);
    git(repo, 'config', '--local', `branch.${branch}.cadence-base`, 'disparue');
    const d = lotDiff(repo, branch);
    expect(d.files).toEqual([]);
    expect(d.failure).toMatch(/disparue|Not a valid|unknown revision/i);
    const causes: string[] = [];
    expect(deducedResources(repo, branch, declaredFor(repo), (c) => causes.push(c))).toEqual([]);
    expect(causes).toHaveLength(1);
  });

  it('R12 — git merge-base ne rend rien : diff vide, aucune erreur', () => {
    const { repo, tree } = repoWithTable();
    const { branch } = tree('L1', ['src/orchestrate/cycle.ts']);
    // une base sans ancêtre commun : merge-base sort en code 1 sans rien écrire
    git(repo, 'checkout', '-q', '--orphan', 'orpheline');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'racine');
    git(repo, 'checkout', '-q', 'main');
    git(repo, 'config', '--local', `branch.${branch}.cadence-base`, 'orpheline');
    const d = lotDiff(repo, branch);
    expect(d.files).toEqual([]);
    expect(d.failure).not.toBeNull();
  });

  it('R12 — dépôt illisible : diff vide, aucune exception', () => {
    expect(lotDiff(join(tempDir(), 'nulle-part'), 'cadence/x/a--L1')).toEqual({ files: [], failure: null });
  });

  it('R12 — relecture à chaque appel, sans cache : un commit ajouté après un premier appel est vu', () => {
    const { repo, tree } = repoWithTable();
    const { dir, branch } = tree('L1', ['docs/x.md']);
    const declared = declaredFor(repo);
    expect(deducedResources(repo, branch, declared)).toEqual(['docs']);
    mkdirSync(join(dir, 'src/orchestrate'), { recursive: true });
    writeFileSync(join(dir, 'src/orchestrate/cycle.ts'), 'neuf\n');
    git(dir, 'add', '--', 'src/orchestrate/cycle.ts');
    git(dir, 'commit', '-q', '-m', 'feat(L1): cycle');
    expect(deducedResources(repo, branch, declared)).toEqual(['cycle-ts', 'docs']);
  });
});

describe('R5 / R7 — les ressources tenues par une file qui joue : uses: et diff', () => {

  it('R5 — fichier sous deux ressources : les deux sont tenues', () => {
    const { repo, tree } = repoWithTable('resources:\n  cycle-ts: { paths: [src/orchestrate/cycle.ts] }\n  src: { paths: [src] }\n');
    const { branch } = tree('L1', ['src/orchestrate/cycle.ts']);
    expect(deducedResources(repo, branch, declaredFor(repo))).toEqual(['cycle-ts', 'src']);
  });
});
