import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAcceptationFile, findAcceptation, redSha } from '../src/orchestrate/accept.js';
import { gitRepo } from './helpers.js';
import { git } from './orchestrate-harness.js';
import { DIR, ecritAcceptation } from './accept-helpers.js';
import { sceller } from './montage-sans-vague.js';

// L173 (spec etape-spec, S5) : le fichier acceptation.json et son commit rouge. L852 (retrait des vagues R3) : le contrôle de l'étape accept (checkAcceptation)
// et le verrou des tests rouges pendant une vague (lockViolations, lotStartHead) sont partis avec les vagues, et leurs cas avec eux.

const commitPaths = (repo: string, message: string, ...paths: string[]) => {
  git(repo, 'add', '--', ...paths);
  git(repo, 'commit', '-q', '-m', message, '--', ...paths);
};

describe('acceptation-<lot>.json : un fichier par lot', () => {
  it('acceptation-<lot>.json et l’ancien acceptation.json sont reconnus comme fichiers d’acceptation', () => {
    expect(isAcceptationFile('docs/specs/x/acceptation-app-L7.json')).toBe(true);
    expect(isAcceptationFile('docs/specs/x/acceptation.json')).toBe(true);
    expect(isAcceptationFile('docs/specs/x/acceptation-notes.txt')).toBe(false);
    expect(isAcceptationFile('docs/specs/x/fiche.yaml')).toBe(false);
  });
});

describe('acceptation.json : lecture', () => {
  it('findAcceptation retrouve celui du lot, redSha le commit qui l’a ajouté', () => {
    const repo = gitRepo();
    const a = ecritAcceptation(repo);
    expect(findAcceptation(repo, DIR, 'L1')).toBe(a.json);
    expect(findAcceptation(repo, DIR, 'L2')).toBeNull();
    expect(redSha(repo, a.json)).toBe(a.sha);
  });
});

describe('scellé par le programme : empreintes et commit rouge', () => {
  const scelleEtCommite = (repo: string, json: string) => {
    sceller(repo, json);
    commitPaths(repo, 'test(L1): acceptation scellée', json);
    return git(repo, 'rev-parse', 'HEAD');
  };

  it('le scellé ajoute l’empreinte de chaque fichier listé ; le commit rouge est alors le commit du scellé', () => {
    const repo = gitRepo();
    const a = ecritAcceptation(repo);
    const seal = scelleEtCommite(repo, a.json);
    const doc = JSON.parse(readFileSync(join(repo, a.json), 'utf8'));
    expect(doc.empreintes[a.test]).toBe(git(repo, 'hash-object', a.test));
    expect(redSha(repo, a.json)).toBe(seal);
    expect(redSha(repo, a.json)).not.toBe(a.sha);
  });
});
