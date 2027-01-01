// Relecture de L1377, défaut 3 : un dossier de porte.worktreeDeps que porte.gate.install lit sans l'installer (un paquet « file:vendor/outil ») lui est donné,
// à part de l'arbre principal. Mis de côté, « npm ci » réussissait sans poser l'outil et la porte sortait en 127.
// Quand ce fichier tourne : la porte rapide d'un lot qui touche le module, la suite entière de la porte de fin, et la CI, avant l'arrivée sur main.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { depot, git } from './run-outils.js';
import { ecrire, lire, preparer, valide, verifier, type Run } from './preparation-outils.js';
import { join } from 'node:path';

const bash = (cwd: string, c: string) => spawnSync('bash', ['-c', c], { cwd, encoding: 'utf8' }).status;

/** L'arbre principal et sa copie, `deps` déclarées et liées en dur comme au lancement d'un run. */
function principalEtCopie(deps: string[], install: string) {
  const repo = depot();
  ecrire(repo, '.gitignore', 'node_modules\nvendor\nlocal.txt\n'); ecrire(repo, 'cadence.yaml', `porte:\n  worktreeDeps: [${deps.join(', ')}]\n  gate: { install: '${install}' }\n`); valide(repo);
  ecrire(repo, 'vendor/entree', 'principal\n'); ecrire(repo, 'local.txt', 'principal\n');
  const wt = join(repo, '..', 'copie');
  git(repo, 'worktree', 'add', '-q', '--detach', wt);
  for (const d of deps) expect(spawnSync('cp', ['-al', join(repo, d), join(wt, d)]).status).toBe(0);
  return { repo, wt };
}

describe('porte.gate.install : les entrées de porte.worktreeDeps (L1377)', () => {
  it('le paquet « file: » d\'un dossier déclaré : son outil répond encore après « npm ci »', () => {
    const d = depot();
    ecrire(d, '.gitignore', 'node_modules\nvendor\n');
    ecrire(d, 'vendor/outil/o', '#!/bin/sh\n', 0o755);
    ecrire(d, 'vendor/outil/package.json', '{"name":"outil","version":"1.0.0","bin":{"outil":"o"}}');
    ecrire(d, 'package.json', '{"name":"x","version":"1.0.0","dependencies":{"outil":"file:vendor/outil"}}');
    ecrire(d, 'cadence.yaml', 'porte: { worktreeDeps: [node_modules, vendor], gate: { install: npm ci } }\n');
    expect(bash(d, 'rm -rf node_modules && npm i --offline --no-audit --no-fund')).toBe(0);
    valide(d);
    expect(preparer({ repo: d, worktree: d } as Run)).toContain('environnement préparé');
    expect(bash(d, 'node_modules/.bin/outil')).toBe(0);
  });

  const LIT = 'grep -q . vendor/entree && echo ajout >> vendor/entree';
  it.each([['à la première porte', 1], ['à la porte rejouée', 2]])('cadence run, %s : la commande lit le dossier déclaré et n\'écrit que dans sa copie', (_, fois) => {
    const { repo, wt } = principalEtCopie(['vendor'], LIT), e = { repo, worktree: wt } as Run;
    for (let i = 0; i < fois; i++) {
      delete e.preparation;
      if (i) e.preparation = { commande: LIT, cause: 'échec' };
      expect(preparer(e)).toContain('environnement préparé');
    }
    expect(lire(wt, 'vendor/entree')).toBe(`principal\n${'ajout\n'.repeat(fois)}`);
    expect(lire(repo, 'vendor/entree')).toBe('principal\n');
    expect(e.preparation!.reprises).toBeUndefined(); // une entrée donnée n'est pas une dépendance reprise
  });

  it('verify --gate : la même commande, la même copie à part', async () => {
    const { repo, wt } = principalEtCopie(['vendor'], LIT);
    const { texte, preparation } = await verifier(wt, repo, LIT);
    expect(texte).toContain('environnement préparé');
    expect(lire(repo, 'vendor/entree')).toBe('principal\n');
    expect(preparation!.reprises).toBeUndefined();
  });

  it('un fichier déclaré que la commande lit lui est donné aussi', () => {
    const { repo, wt } = principalEtCopie(['local.txt'], 'grep -q principal local.txt && echo copie > local.txt');
    expect(preparer({ repo, worktree: wt } as Run)).toContain('environnement préparé');
    expect(lire(wt, 'local.txt')).toBe('copie\n');
    expect(lire(repo, 'local.txt')).toBe('principal\n');
  });
});
