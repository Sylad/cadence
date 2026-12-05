import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { copyIgnoredFiles } from '../src/porte/worktree.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import { PORTE_KEYS } from '../scripts/cle-porte.mjs';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

/** Dépôt qui ignore `.termes-prives`, `.autre-prive` et `secrets/`, présents dans l'arbre principal seulement ; la porte joue dans la copie jetable. */
function project(porte: string): { repo: string; sha: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n${porte}verify:\n  inPlace: false\n`);
  writeFileSync(join(repo, '.gitignore'), '.termes-prives\n.autre-prive\nsecrets/\n');
  writeFileSync(join(repo, 'suivi.txt'), 'au sha\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  writeFileSync(join(repo, '.termes-prives'), 'terme\n');
  writeFileSync(join(repo, '.autre-prive'), 'autre\n');
  mkdirSync(join(repo, 'secrets', 'cles'), { recursive: true });
  writeFileSync(join(repo, 'secrets', 'cles', 'a.txt'), 'a\n');
  return { repo, sha: git(repo, 'rev-parse', 'HEAD').trim() };
}

async function gate(repo: string, sha: string) {
  const lines: string[] = [];
  const file = join(repo, 'cadence.yaml');
  const code = await verifyGate({ repo, sha, config: readPorteConfig(file), verify: readVerifyConfig(file), out: (l) => lines.push(l) });
  return { code, text: lines.join('\n') };
}

describe('porte.worktreeFiles (L789) : lecture de cadence.yaml', () => {
  it('liste de chemins relatifs, barre finale retirée ; clé connue (aucun avertissement de clé inconnue)', () => {
    const { repo } = project('  worktreeFiles: [.termes-prives, secrets/]\n');
    expect(readPorteConfig(join(repo, 'cadence.yaml')).worktreeFiles).toEqual(['.termes-prives', 'secrets']);
    expect(PORTE_KEYS).toContain('worktreeFiles');
  });

  it.each([['absolu', '[/etc/passwd]'], ['qui sort du dépôt', '[../voisin/.env]'], ['vide', "['']"], ['pas une liste', '.termes-prives'], ['liste vide', '[]']])('refuse un chemin %s', (_, v) => {
    const { repo } = project(`  worktreeFiles: ${v}\n`);
    expect(() => readPorteConfig(join(repo, 'cadence.yaml'))).toThrow(/porte\.worktreeFiles/);
  });
});

describe('porte.worktreeFiles (L789) : la copie jetable de verify --gate', () => {
  it('un fichier ignoré nommé est présent dans la copie ; un fichier ignoré non nommé ne l\'est pas', async () => {
    const { repo, sha } = project('  worktreeFiles: [.termes-prives]\n  test: grep -q terme .termes-prives && test ! -e .autre-prive && test ! -e secrets\n');
    const r = await gate(repo, sha);
    expect(r.text).toContain('fichiers ignorés copiés (porte.worktreeFiles) : .termes-prives');
    expect(r.code).toBe(0);
  });

  it('sans la clé, le fichier ignoré n\'est pas dans la copie (le vécu du 19-11 : rouge dans la copie)', async () => {
    const { repo, sha } = project('  test: test -f .termes-prives\n');
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(r.text).not.toContain('worktreeFiles');
  });

  it('un fichier dans un dossier ignoré, et un dossier entier : leurs parents sont créés dans la copie', async () => {
    const { repo, sha } = project('  worktreeFiles: [secrets/cles/a.txt]\n  test: test -f secrets/cles/a.txt\n');
    expect((await gate(repo, sha)).code).toBe(0);
    const p = project('  worktreeFiles: [secrets]\n  test: test -f secrets/cles/a.txt && test ! -L secrets\n');
    expect((await gate(p.repo, p.sha)).code).toBe(0);
  });

  it('un chemin nommé absent de l\'arbre principal est signalé clairement, la porte joue et dit son verdict', async () => {
    const { repo, sha } = project('  worktreeFiles: [.termes-prives, .introuvable]\n  test: test -f .termes-prives\n');
    const r = await gate(repo, sha);
    expect(r.text).toContain(`⚠ porte.worktreeFiles : absent(s) de l'arbre principal ${repo}, non copié(s) : .introuvable`);
    expect(r.text).toContain('fichiers ignorés copiés (porte.worktreeFiles) : .termes-prives');
    expect(r.code).toBe(0);
  });

  it('un test qui lit le chemin absent est rouge, et la sortie en nomme la cause', async () => {
    const { repo, sha } = project('  worktreeFiles: [.introuvable]\n  test: test -f .introuvable\n');
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/absent\(s\) de l'arbre principal .*\.introuvable — un test qui les lit sera rouge dans la copie/);
  });

  it('un chemin suivi au sha n\'est pas écrasé par la version modifiée de l\'arbre principal', async () => {
    const { repo, sha } = project('  worktreeFiles: [suivi.txt]\n  test: grep -q "au sha" suivi.txt\n');
    writeFileSync(join(repo, 'suivi.txt'), 'modifié\n');
    const r = await gate(repo, sha);
    expect(r.code).toBe(0);
    expect(r.text).toContain('porte.worktreeFiles : déjà présent(s) au sha (suivi(s)), non écrasé(s) : suivi.txt');
  });
});

describe('copyIgnoredFiles (L789)', () => {
  it('copie, ne relie pas : la copie est un vrai fichier, indépendant de l\'arbre principal', async () => {
    const { repo } = project('  worktreeFiles: [.termes-prives]\n');
    const dir = tempDir();
    const r = await copyIgnoredFiles(repo, dir, ['.termes-prives', 'absent']);
    expect(r).toEqual({ copied: ['.termes-prives'], missing: ['absent'], present: [] });
    expect(lstatSync(join(dir, '.termes-prives')).isSymbolicLink()).toBe(false);
    writeFileSync(join(repo, '.termes-prives'), 'changé\n');
    expect(readFileSync(join(dir, '.termes-prives'), 'utf8')).toBe('terme\n');
  });
});
