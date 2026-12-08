// L1115 (retour du compte pro, 08-12) : le compte des directives `prettier-ignore` ne lit que les fichiers que Prettier ouvre. Un fichier exclu par
// .prettierignore (gitignore, relatif au dossier du .prettierignore) n'a pas de directive pour lui ; .cadence/ (bases gelées qui citent ces clés) jamais.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { lireDirectives } from '../scripts/analyse.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
const ecrire = (r: string, f: string, t: string) => { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), t); };
const DIRECTIVE = '// prettier-ignore\nconst a  = 1;\n';
const BASE = '.cadence/analyse/format-prettier.json';

function depot(prettierignore: string | null): string {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main');
  ecrire(r, 'src/a.ts', DIRECTIVE);
  ecrire(r, 'src/genere/b.ts', DIRECTIVE);
  ecrire(r, 'fixtures/c.ts', DIRECTIVE);
  ecrire(r, 'web/gen/d.ts', DIRECTIVE);
  ecrire(r, 'web/e.ts', DIRECTIVE);
  // la base gelée cite les directives dans ses clés : elle ne compte jamais (L1108), même sans .prettierignore
  ecrire(r, BASE, `${JSON.stringify({ 'src/a.ts|directive:prettier-ignore': 1, 'web/e.ts|directive:prettier-ignore': 1 }, null, 2)}\n`);
  if (prettierignore !== null) ecrire(r, '.prettierignore', prettierignore);
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
  return r;
}
const cles = (r: string, dir = '.') => Object.keys(lireDirectives(r, dir, 'prettier-list')).map((k) => k.replace('|directive:prettier-ignore', '')).sort();

describe('L1115 — .prettierignore respecté dans le compte des directives prettier-ignore', () => {
  it('sans .prettierignore : chaque fichier suivi compte, la base gelée jamais', () => {
    expect(cles(depot(null))).toEqual(['fixtures/c.ts', 'src/a.ts', 'src/genere/b.ts', 'web/e.ts', 'web/gen/d.ts']);
  });

  it('un fichier ou dossier exclu par .prettierignore ne compte pas ; une négation le rend', () => {
    const r = depot('# généré\nsrc/genere/\nfixtures\n**/gen/*\n!web/gen/d.ts\n');
    expect(cles(r)).toEqual(['src/a.ts', 'web/e.ts', 'web/gen/d.ts']);
    // comme gitignore (et node-ignore, que lit Prettier) : un dossier exclu ne rend pas ses fichiers à une négation
    ecrire(r, '.prettierignore', 'gen\n!web/gen/d.ts\n');
    expect(cles(r)).toEqual(['fixtures/c.ts', 'src/a.ts', 'src/genere/b.ts', 'web/e.ts']);
    expect(lireDirectives(r, '.', 'prettier-list')['src/a.ts|directive:prettier-ignore']).toBe(1);
  });

  it('un motif ancré est relatif au dossier du .prettierignore', () => {
    const r = depot('/gen\n');
    expect(cles(r)).toEqual(['fixtures/c.ts', 'src/a.ts', 'src/genere/b.ts', 'web/e.ts', 'web/gen/d.ts']);
    ecrire(r, 'web/.prettierignore', '/gen\n');
    git(r, 'add', '-A');
    expect(cles(r, 'web')).toEqual(['web/e.ts']);
  });

  it('les autres formats ne lisent pas .prettierignore', () => {
    const r = depot('src\n');
    ecrire(r, 'src/x.py', 'x = 1  # fmt: skip\n');
    git(r, 'add', '-A');
    expect(lireDirectives(r, '.', 'ruff-format')).toEqual({ 'src/x.py|directive:fmt-off': 1 });
  });
});
