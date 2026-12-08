// L1108 (issue #80) : les fichiers sous .cadence/ ne comptent jamais dans la mesure de cadence analyse, ni directives ni violations. Vécu au compte pro :
// la base gelée au premier passage (.cadence/analyse/format-prettier.json) cite les directives prettier-ignore existantes dans ses clés ; lireDirectives la
// comptait comme un fichier du projet, d'où 0 → 3 contre main et une porte rouge sans faute.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { lireDirectives, main } from '../scripts/analyse.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
async function cadence(cwd: string, ...argv: string[]): Promise<{ code: number; sortie: string }> {
  const l: string[] = [];
  const code = await main(argv, { cwd, out: (x) => l.push(x), err: (x) => l.push(x) });
  return { code, sortie: l.join('\n') };
}

// Un faux Prettier : `--list-different` liste chaque fichier suivi (ou neuf non ignoré) qui contient « MAL », .cadence/ compris : comme le vrai, il ne
// sait rien de cadence ; c'est la mesure qui doit écarter l'outillage.
const PRETTIER = `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const { readFileSync, statSync } = require('node:fs');
if (!process.argv.includes('--list-different')) process.exit(9);
const fichiers = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\\n').filter((f) => f && !f.startsWith('node_modules') && statSync(f, { throwIfNoEntry: false })?.isFile());
let code = 0;
for (const f of fichiers) if (readFileSync(f, 'utf8').includes('MAL')) { console.log(f); code = 1; }
process.exit(code);
`;
const BASE = '.cadence/analyse/format-prettier.json';

/** main sans base du formatage (avant L1070), trois prettier-ignore existants dans src/ ; la branche lot part de main. */
function depot(): string {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main');
  mkdirSync(join(r, 'src'));
  mkdirSync(join(r, 'node_modules/.bin'), { recursive: true });
  writeFileSync(join(r, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(r, 'node_modules/.bin/prettier'), PRETTIER);
  chmodSync(join(r, 'node_modules/.bin/prettier'), 0o755);
  writeFileSync(join(r, 'cadence.yaml'), 'analyse:\n  - name: lint\n    command: echo []\n    format: eslint-json\n');
  writeFileSync(join(r, 'package.json'), '{ "name": "p", "devDependencies": { "prettier": "3.3.0" } }\n');
  writeFileSync(join(r, 'src/a.ts'), '// prettier-ignore\nconst a  = 1;\n');
  writeFileSync(join(r, 'src/b.ts'), '// prettier-ignore\nconst b  = 1;\n// prettier-ignore\nconst c  = 1;\n');
  writeFileSync(join(r, 'src/vieux.js'), 'MAL formé\n');
  mkdirSync(join(r, '.cadence/analyse'), { recursive: true });
  writeFileSync(join(r, '.cadence/analyse/lint.json'), '{}\n');
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
  git(r, 'checkout', '-qb', 'lot');
  return r;
}

describe('L1108 — .cadence/ hors de la mesure (issue #80)', () => {
  it('base gelée au premier passage puis commitée : analyse --contre main ne trouve aucune clé nouvelle', async () => {
    const r = depot();
    const gel = await cadence(r, '--contre', 'main');
    expect(gel.sortie).toContain('base gelée au premier passage : format-prettier');
    expect(gel.code).toBe(0);
    const texte = readFileSync(join(r, BASE), 'utf8');
    expect(JSON.parse(texte)).toEqual({ 'src/a.ts|directive:prettier-ignore': 1, 'src/b.ts|directive:prettier-ignore': 2, 'src/vieux.js|format': 1 });
    // la base cite bien les directives : sans la règle, elle les ferait compter
    expect(texte.match(/prettier-ignore/g)).toHaveLength(2);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'chore: base du formatage gelée');
    const porte = await cadence(r, '--contre', 'main');
    expect(porte.sortie).not.toContain('.cadence/analyse/format-prettier.json|');
    expect(porte.sortie).not.toMatch(/\d+ → \d+/);
    expect(porte.code).toBe(0);
  });

  it('ni directive ni violation d\'un fichier sous .cadence/ ; le même contenu ailleurs compte toujours', async () => {
    const r = depot();
    expect((await cadence(r, '--contre', 'main')).code).toBe(0);
    mkdirSync(join(r, '.cadence/demandes'), { recursive: true });
    writeFileSync(join(r, '.cadence/demandes/D-1.json'), '{ "texte": "MAL // prettier-ignore /* eslint-disable */" }\n');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'registre');
    const porte = await cadence(r, '--contre', 'main');
    expect(porte.sortie).not.toContain('D-1.json');
    expect(porte.code).toBe(0);
    expect(lireDirectives(r, '.', 'prettier-list')).toEqual({ 'src/a.ts|directive:prettier-ignore': 1, 'src/b.ts|directive:prettier-ignore': 2 });
    // .cadence/ à la racine seulement : un dossier voisin au nom proche compte
    mkdirSync(join(r, '.cadencex'));
    writeFileSync(join(r, '.cadencex/c.ts'), '// prettier-ignore\n');
    git(r, 'add', '-A');
    expect(lireDirectives(r, '.', 'prettier-list')['.cadencex/c.ts|directive:prettier-ignore']).toBe(1);
    git(r, 'rm', '-rqf', '.cadencex');
    writeFileSync(join(r, 'src/D-1.json'), '{ "texte": "MAL // prettier-ignore" }\n');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'feat: neuf');
    const rouge = await cadence(r, '--contre', 'main');
    expect(rouge.code).toBe(1);
    expect(rouge.sortie).toContain('src/D-1.json|format : 0 → 1');
    expect(rouge.sortie).toContain('src/D-1.json|directive:prettier-ignore : 0 → 1');
  });

});
