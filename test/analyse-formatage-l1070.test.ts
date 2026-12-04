// L1070 (D-31 parent) : le formatage devient une règle du cliquet de cadence analyse. Le formateur du projet est détecté par techno (Prettier, ruff format,
// Spotless ou google-java-format), joué en vérification (sans écrire), et chaque fichier non formaté compte `fichier|format` : l'existant passe, un fichier
// mal formaté ajouté par un lot fait rougir la porte ; sans formateur, la sortie le dit et rien n'échoue.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { lireDirectives, main } from '../scripts/analyse.mjs';
import { AUCUN_FORMATEUR, avecFormateurs, detecterFormateurs, LECTEURS_FORMAT } from '../scripts/formatage.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
async function cadence(cwd: string, ...argv: string[]): Promise<{ code: number; sortie: string }> {
  const l: string[] = [];
  const code = await main(argv, { cwd, out: (x) => l.push(x), err: (x) => l.push(x) });
  return { code, sortie: l.join('\n') };
}
const lecteur = (fichiers: Record<string, string>) => (f: string) => fichiers[f] ?? null;
const noms = (fichiers: Record<string, string>) => detecterFormateurs(lecteur(fichiers)).map((d) => [d.techno, d.source, d.outil.name, d.outil.command, d.outil.configs]);

describe('L1070 — la détection du formateur, par techno', () => {
  it('Prettier : une config à la racine, la clé prettier ou la dépendance de package.json ; .prettierignore est une config gardée', () => {
    const cmd = 'npx --no -- prettier --list-different --no-error-on-unmatched-pattern .';
    expect(noms({ '.prettierrc.json': '{}', '.prettierignore': 'dist\n' })).toEqual([['JS/TS', '.prettierrc.json', 'format-prettier', cmd, ['.prettierrc.json', '.prettierignore']]]);
    expect(noms({ 'prettier.config.mjs': 'export default {}' })).toEqual([['JS/TS', 'prettier.config.mjs', 'format-prettier', cmd, ['prettier.config.mjs']]]);
    expect(noms({ 'package.json': '{ "devDependencies": { "prettier": "3.3.0" } }' })).toEqual([['JS/TS', 'package.json (dépendance prettier)', 'format-prettier', cmd, []]]);
    expect(noms({ 'package.json': '{ "prettier": { "semi": false } }' })).toEqual([['JS/TS', 'package.json (clé prettier)', 'format-prettier', cmd, []]]);
    // un projet JS sans Prettier, un package.json illisible : aucun formateur
    expect(noms({ 'package.json': '{ "devDependencies": { "eslint": "9.0.0", "prettier-plugin-x": "1" } }' })).toEqual([]);
    expect(noms({ 'package.json': '{ pas du json' })).toEqual([]);
  });

  it('ruff format : ruff.toml, [tool.ruff] ou ruff en dépendance dans pyproject.toml, ruff dans un requirements*.txt', () => {
    const cmd = 'ruff format --check --no-cache .';
    expect(noms({ 'ruff.toml': 'line-length = 100\n' })).toEqual([['Python', 'ruff.toml', 'format-ruff', cmd, ['ruff.toml']]]);
    expect(noms({ 'pyproject.toml': '[project]\nname = "p"\n\n[tool.ruff]\nline-length = 100\n' })).toEqual([['Python', 'pyproject.toml', 'format-ruff', cmd, []]]);
    expect(noms({ 'pyproject.toml': '[project]\ndependencies = ["ruff>=0.5"]\n' })).toEqual([['Python', 'pyproject.toml', 'format-ruff', cmd, []]]);
    expect(noms({ 'pyproject.toml': '[tool.poetry.group.dev.dependencies]\nruff = "^0.5"\n' })[0]?.[2]).toBe('format-ruff');
    expect(noms({ 'requirements-dev.txt': 'pytest\nruff==0.6.0\n' })).toEqual([['Python', 'requirements-dev.txt', 'format-ruff', cmd, []]]);
    // un projet Python sans ruff (black, flake8) : aucun formateur
    expect(noms({ 'pyproject.toml': '[project]\ndependencies = ["black", "flake8"]\n', 'requirements.txt': 'black\n' })).toEqual([]);
  });

  it('Java : Spotless (Maven, Gradle avec ou sans gradlew) avant google-java-format ; un pom sans formateur ne détecte rien', () => {
    expect(noms({ 'pom.xml': '<artifactId>spotless-maven-plugin</artifactId>' })).toEqual([['Java', 'pom.xml', 'format-spotless', 'mvn -q -B spotless:check', []]]);
    expect(noms({ 'build.gradle.kts': 'plugins { id("com.diffplug.spotless") version "6.25.0" }', gradlew: '#!/bin/sh' }))
      .toEqual([['Java', 'build.gradle.kts', 'format-spotless', './gradlew -q spotlessCheck', []]]);
    expect(noms({ 'build.gradle': 'spotless {\n  java { googleJavaFormat() }\n}' })[0]?.[3]).toBe('gradle -q spotlessCheck');
    // Spotless configuré avec google-java-format : Spotless joue
    expect(noms({ 'pom.xml': '<artifactId>spotless-maven-plugin</artifactId><googleJavaFormat/><artifactId>google-java-format</artifactId>' })[0]?.[2]).toBe('format-spotless');
    expect(noms({ 'pom.xml': '<artifactId>fmt-maven-plugin</artifactId>' })).toEqual([
      ['Java', 'pom.xml', 'format-google-java-format', "git ls-files -z -- '*.java' | xargs -0 -r google-java-format --dry-run", []],
    ]);
    expect(noms({ 'build.gradle': 'dependencies { implementation "com.google.googlejavaformat:google-java-format:1.22.0" }' })[0]?.[1]).toBe('build.gradle');
    expect(noms({ 'pom.xml': '<artifactId>maven-checkstyle-plugin</artifactId>' })).toEqual([]);
  });

  it('un dépôt à plusieurs technos a un formateur par techno ; aucun fichier : aucun formateur', () => {
    expect(noms({ '.prettierrc': '{}', 'ruff.toml': '', 'pom.xml': 'spotless-maven-plugin' }).map((n) => n[2])).toEqual(['format-prettier', 'format-ruff', 'format-spotless']);
    expect(noms({})).toEqual([]);
  });

  it('les formateurs détectés rejoignent les outils déclarés ; une entrée déclarée du même nom ou du même format remplace la détection ; sans outil déclaré, rien', () => {
    const lint = { name: 'lint', command: 'x', format: 'eslint-json', dir: '.', baseline: '.cadence/analyse/lint.json', configs: [] };
    const lire = lecteur({ '.prettierrc': '{}', 'ruff.toml': '' });
    expect(avecFormateurs([lint], lire).map((o) => o.name)).toEqual(['lint', 'format-prettier', 'format-ruff']);
    const web = { ...lint, name: 'web-format', format: 'prettier-list', dir: 'web' };
    expect(avecFormateurs([lint, web], lire).map((o) => o.name)).toEqual(['lint', 'web-format', 'format-ruff']);
    expect(avecFormateurs([lint, { ...lint, name: 'format-ruff' }], lire).map((o) => o.name)).toEqual(['lint', 'format-ruff', 'format-prettier']);
    expect(avecFormateurs([], lire)).toEqual([]);
  });
});

describe('L1070 — les sorties des formateurs en vérification', () => {
  const R = '/r';
  const { 'prettier-list': prettier, 'ruff-format': ruff, spotless, 'google-java-format': gjf } = LECTEURS_FORMAT;

  it('prettier --list-different : un fichier par ligne, un fichier illisible sous syntax-error ; code 1 sans liste, ou plus de 2 : jamais « formaté »', () => {
    expect(prettier('src/a.ts\nREADME.md\n', R, 'web', 1, '')).toEqual({ 'web/src/a.ts|format': 1, 'web/README.md|format': 1 });
    expect(prettier('src/a.ts\n', R, '.', 2, '[error] src/b.ts: SyntaxError: Unexpected token (1:5)\n[error] > 1 | const = 1\n')).toEqual({ 'src/a.ts|format': 1, 'src/b.ts|syntax-error': 1 });
    expect(prettier('', R, '.', 0, '')).toEqual({});
    expect(() => prettier('', R, '.', 1, 'npx canceled due to missing packages')).toThrow('prettier a échoué (code 1) sans lister de fichier : npx canceled');
    expect(() => prettier('', R, '.', 2, '[error] Invalid configuration')).toThrow('code 2');
    expect(() => prettier('src/a.ts\n', R, '.', 127, 'prettier: not found')).toThrow('code 127');
    expect(() => prettier('', R, '.', null, '')).toThrow('code null');
  });

  it('ruff format --check : « Would reformat: », une erreur d\'analyse sous syntax-error ; code 2 sans rien de lisible : erreur', () => {
    const sortie = 'Would reformat: app/a.py\nWould reformat: app/b.py\n2 files would be reformatted, 3 files already formatted\n';
    expect(ruff(sortie, R, '.', 1, '')).toEqual({ 'app/a.py|format': 1, 'app/b.py|format': 1 });
    expect(ruff('', R, 'back', 2, 'error: Failed to parse app/c.py:1:7: Expected an expression\n')).toEqual({ 'back/app/c.py|syntax-error': 1 });
    expect(ruff('5 files already formatted\n', R, '.', 0, '')).toEqual({});
    expect(() => ruff('', R, '.', 2, 'ruff failed: invalid config')).toThrow('ruff format a échoué (code 2)');
    expect(() => ruff('', R, '.', 127, 'ruff: command not found')).toThrow('code 127');
  });

  it('spotless (Maven, Gradle) : les fichiers au premier retrait, pas les lignes de diff ; les fichiers non listés comptent sous (autres fichiers)', () => {
    const maven = [
      '[ERROR] Failed to execute goal com.diffplug.spotless:spotless-maven-plugin:2.43.0:check (default-cli) on project p: The following files had format violations:',
      '[ERROR]     src/main/java/p/A.java',
      '[ERROR]         @@ -1,3 +1,3 @@',
      '[ERROR]         -class A {  }',
      '[ERROR]         +class A {}',
      '[ERROR]     src/main/java/p/B.java',
      '[ERROR]         @@ -2 +2 @@',
      '[ERROR]     Violations also present in 12 other files.',
      '[ERROR] Run \'mvn spotless:apply\' to fix these violations.',
      '[ERROR] -> [Help 1]',
    ].join('\n');
    expect(spotless(maven, R, 'back', 1, '')).toEqual({ 'back/src/main/java/p/A.java|format': 1, 'back/src/main/java/p/B.java|format': 1, '(autres fichiers)|format': 12 });
    const gradle = [
      '* What went wrong:', 'Execution failed for task \':spotlessJavaCheck\'.', '> The following files had format violations:',
      '      src/main/java/p/A.java', '          @@ -1 +1 @@', '          -x', 'Violations also present in:', '      src/main/java/p/C.java',
      '  Run \'gradlew :spotlessApply\' to fix these violations.', '', '* Try:',
    ].join('\n');
    expect(spotless('', R, '.', 1, gradle)).toEqual({ 'src/main/java/p/A.java|format': 1, 'src/main/java/p/C.java|format': 1 });
    expect(spotless('BUILD SUCCESSFUL\n', R, '.', 0, '')).toEqual({});
    expect(() => spotless('[ERROR] Failed to execute goal: Could not resolve dependencies', R, '.', 1, '')).toThrow('spotless a échoué (code 1)');
  });

  it('google-java-format --dry-run : un fichier à reformater par ligne, une erreur de syntaxe sous syntax-error ; un échec sans liste : erreur', () => {
    expect(gjf('src/A.java\nsrc/B.java\n', R, '.', 0, '')).toEqual({ 'src/A.java|format': 1, 'src/B.java|format': 1 });
    expect(gjf('', R, '.', 123, 'src/C.java:3:9: error: class, interface, enum, or record expected\n')).toEqual({ 'src/C.java|syntax-error': 1 });
    expect(gjf('', R, '.', 0, '')).toEqual({});
    expect(() => gjf('', R, '.', 127, 'xargs: google-java-format: No such file or directory')).toThrow('google-java-format a échoué (code 127)');
  });
});

describe('L1070 — les commentaires qui soustraient du code au formateur sont comptés', () => {
  it('prettier-ignore (sans compter -end), # fmt: off, # fmt: skip, # yapf: disable, spotless:off ; rien ailleurs', () => {
    const r = tempDir();
    git(r, 'init', '-q');
    writeFileSync(join(r, 'a.ts'), '// prettier-ignore\nconst a  = 1;\n');
    writeFileSync(join(r, 'b.md'), '<!-- prettier-ignore-start -->\n| a |\n<!-- prettier-ignore-end -->\n');
    writeFileSync(join(r, 'c.txt'), 'prettier-ignore\n');
    writeFileSync(join(r, 'd.py'), 'x = [1,2]  # fmt: skip\n# fmt: off\ny=1\n# fmt: on\n# yapf: disable\nz = 1\n');
    writeFileSync(join(r, 'E.java'), '// spotless:off\nclass E {}\n// spotless:on\n');
    git(r, 'add', '-A');
    expect(lireDirectives(r, '.', 'prettier-list')).toEqual({ 'a.ts|directive:prettier-ignore': 1, 'b.md|directive:prettier-ignore': 1 });
    expect(lireDirectives(r, '.', 'ruff-format')).toEqual({ 'd.py|directive:fmt-off': 3 });
    expect(lireDirectives(r, '.', 'spotless')).toEqual({ 'E.java|directive:spotless-off': 1 });
    expect(lireDirectives(r, '.', 'google-java-format')).toEqual({});
  });
});

// Un faux Prettier dans node_modules/.bin (npx le prend sans réseau) : `--list-different` liste les fichiers suivis qui contiennent « MAL », écrit
// `[error] f: SyntaxError` pour ceux qui contiennent « CASSE » (code 2), et n'écrit jamais rien d'autre.
const PRETTIER = `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
if (!process.argv.includes('--list-different')) process.exit(9);
const fichiers = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\\n').filter((f) => f && existsSync(f));
let code = 0;
for (const f of fichiers) {
  const t = readFileSync(f, 'utf8');
  if (t.includes('CASSE')) { console.error('[error] ' + f + ': SyntaxError: Unexpected token (1:1)'); code = 2; }
  else if (t.includes('MAL')) { console.log(f); code = Math.max(code, 1); }
}
process.exit(code);
`;

/** Un dépôt qui déclare un outil (un faux lint sans violation) et dépend de Prettier ; `src/vieux.js` est mal formé, sur main avec ses lignes de base. */
async function depot(o: { prettier?: boolean } = {}): Promise<string> {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main');
  mkdirSync(join(r, 'src'));
  mkdirSync(join(r, 'node_modules/.bin'), { recursive: true });
  writeFileSync(join(r, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(r, 'node_modules/.bin/prettier'), PRETTIER);
  chmodSync(join(r, 'node_modules/.bin/prettier'), 0o755);
  writeFileSync(join(r, 'cadence.yaml'), 'analyse:\n  - name: lint\n    command: echo []\n    format: eslint-json\n');
  writeFileSync(join(r, 'package.json'), `{ "name": "p", "devDependencies": { ${o.prettier === false ? '' : '"prettier": "3.3.0"'} } }\n`);
  writeFileSync(join(r, 'src/vieux.js'), 'MAL formé\n');
  writeFileSync(join(r, 'src/propre.js'), 'ok\n');
  expect((await cadence(r, '--init')).code).toBe(0);
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
  git(r, 'checkout', '-qb', 'lot');
  return r;
}
const BASE = '.cadence/analyse/format-prettier.json';

describe('L1070 — le formatage dans le cliquet : l\'existant passe, un fichier mal formaté ajouté fait rougir la porte', () => {
  it('--init gèle les fichiers non formatés ; la porte passe sur l\'existant, rougit sur un fichier ajouté ou rendu mal formé, repasse une fois formaté', async () => {
    const r = await depot();
    expect(JSON.parse(readFileSync(join(r, BASE), 'utf8'))).toEqual({ 'src/vieux.js|format': 1 });
    const vert = await cadence(r, '--contre', 'main');
    expect(vert.sortie).toContain('analyse : format-prettier (.cadence/analyse/format-prettier.json) : rien n\'empire (1 violation(s), 1 gelée(s)).');
    expect(vert.sortie).not.toContain('aucun formateur');
    expect(vert.code).toBe(0);
    // l'existant touché sans être reformaté passe toujours
    writeFileSync(join(r, 'src/vieux.js'), 'MAL formé\nencore\n');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'feat: vieux');
    expect((await cadence(r, '--contre', 'main')).code).toBe(0);
    // un fichier mal formaté ajouté par le lot : rouge, la clé nommée
    writeFileSync(join(r, 'src/neuf.js'), 'MAL\n');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'feat: neuf');
    const rouge = await cadence(r, '--contre', 'main');
    expect(rouge.code).toBe(1);
    expect(rouge.sortie).toContain('src/neuf.js|format : 0 → 1');
    // formaté : vert
    writeFileSync(join(r, 'src/neuf.js'), 'bien\n');
    expect((await cadence(r, '--contre', 'main')).code).toBe(0);
    // un fichier existant et propre rendu mal formé : rouge aussi ; illisible pour le formateur : rouge sous syntax-error
    writeFileSync(join(r, 'src/propre.js'), 'MAL\n');
    expect((await cadence(r, '--contre', 'main')).sortie).toContain('src/propre.js|format : 0 → 1');
    writeFileSync(join(r, 'src/propre.js'), 'CASSE\n');
    const casse = await cadence(r, '--contre', 'main');
    expect([casse.code, casse.sortie.includes('src/propre.js|syntax-error : 0 → 1')]).toEqual([1, true]);
  });

  it('sans --contre aussi (cadence analyse en local) ; un prettier-ignore ajouté empire comme un fichier mal formé ; un gain se signale', async () => {
    const r = await depot();
    writeFileSync(join(r, 'src/neuf.ts'), '// prettier-ignore\nconst a  = 1;\n');
    git(r, 'add', '-A'); // les directives se comptent dans les fichiers suivis par git
    const ignore = await cadence(r);
    expect([ignore.code, ignore.sortie.includes('src/neuf.ts|directive:prettier-ignore : 0 → 1')]).toEqual([1, true]);
    writeFileSync(join(r, 'src/neuf.ts'), 'const a = 1;\n');
    writeFileSync(join(r, 'src/vieux.js'), 'formé\n');
    const mieux = await cadence(r);
    expect([mieux.code, mieux.sortie.includes('format-prettier (.cadence/analyse/format-prettier.json) : rien n\'empire (0 violation(s), 1 gelée(s)) ; 1 mesure(s) ont baissé')]).toEqual([0, true]);
  });

  it('Prettier détecté mais absent de node_modules : le formateur ne rend rien, code 2, jamais « tout est formaté »', async () => {
    const r = await depot();
    execFileSync('rm', ['-rf', join(r, 'node_modules')]);
    const sans = await cadence(r);
    expect(sans.code).toBe(2);
    expect(sans.sortie).toContain('prettier a échoué');
  });

  it('sans formateur : la sortie le dit, rien n\'échoue ; un formateur déclaré sous analyse: (même format) compte comme détecté', async () => {
    const r = await depot({ prettier: false });
    expect(existsSync(join(r, BASE))).toBe(false);
    const sans = await cadence(r, '--contre', 'main');
    expect(sans.sortie.split('\n')).toEqual([
      'analyse : lint (.cadence/analyse/lint.json) : rien n\'empire (0 violation(s), 0 gelée(s)).',
      `analyse : ${AUCUN_FORMATEUR}`,
    ]);
    expect(sans.code).toBe(0);
    // --outil : on ne parle que de l'outil demandé
    expect((await cadence(r, '--outil', 'lint')).sortie).not.toContain('aucun formateur');
    writeFileSync(join(r, 'cadence.yaml'), 'analyse:\n  - name: lint\n    command: echo []\n    format: eslint-json\n  - name: style\n    command: npx --no -- prettier --list-different .\n    format: prettier-list\n');
    expect((await cadence(r, '--init', '--outil', 'style')).code).toBe(0);
    expect((await cadence(r)).sortie).not.toContain('aucun formateur');
  });
});

describe('L1070 — le formateur détecté est un outil du cliquet : sa base naît déclarée, il ne s\'enlève pas en silence', () => {
  it('un lot qui ajoute Prettier : sans la ligne Analyse-adoption la porte refuse et la nomme ; avec, elle passe et dit la base neuve', async () => {
    const r = await depot({ prettier: false });
    writeFileSync(join(r, 'package.json'), '{ "name": "p", "devDependencies": { "prettier": "3.3.0" } }\n');
    const sansBase = await cadence(r, '--contre', 'main');
    expect(sansBase.code).toBe(1);
    expect(sansBase.sortie).toContain('« Analyse-adoption: format-prettier »');
    expect((await cadence(r, '--init', '--outil', 'format-prettier')).code).toBe(0);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'chore: prettier');
    expect((await cadence(r, '--contre', 'main')).code).toBe(1);
    git(r, 'commit', '-q', '--amend', '-m', 'chore: prettier', '-m', 'Analyse-adoption: format-prettier');
    const porte = await cadence(r, '--contre', 'main');
    expect(porte.sortie).toContain('analyse : ligne de base neuve : format-prettier (.cadence/analyse/format-prettier.json) — adoption déclarée');
    expect(porte.code).toBe(0);
  });

  it('un projet qui avait déjà Prettier et des outils déclarés (mise à jour de cadence) : la première porte refuse et nomme la ligne, une fois', async () => {
    const r = await depot();
    git(r, 'checkout', '-q', 'main');
    git(r, 'rm', '-q', BASE); git(r, 'commit', '-qm', 'avant L1070 : pas de base du formatage');
    git(r, 'checkout', '-q', '-B', 'lot');
    const refus = await cadence(r, '--contre', 'main');
    expect([refus.code, refus.sortie.includes('.cadence/analyse/format-prettier.json (nouveau)'), refus.sortie.includes('« Analyse-adoption: format-prettier »')]).toEqual([1, true, true]);
    expect((await cadence(r, '--init', '--outil', 'format-prettier')).code).toBe(0);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'chore: formatage', '-m', 'Analyse-adoption: format-prettier');
    expect((await cadence(r, '--contre', 'main')).code).toBe(0);
    writeFileSync(join(r, 'src/neuf.js'), 'MAL\n');
    expect((await cadence(r, '--contre', 'main')).sortie).toContain('src/neuf.js|format : 0 → 1');
  });

  it('retirer Prettier pour échapper au cliquet, ou ajouter un .prettierignore : refusé hors d\'un lot de config', async () => {
    const r = await depot();
    writeFileSync(join(r, 'package.json'), '{ "name": "p", "devDependencies": {} }\n');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'chore: sans prettier');
    const retire = await cadence(r, '--contre', 'main');
    expect(retire.code).toBe(1);
    expect(retire.sortie).toContain('cadence.yaml#analyse.format-prettier (supprimé)');
    git(r, 'reset', '-q', '--hard', 'main');
    writeFileSync(join(r, '.prettierignore'), 'src/\n');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'chore: ignore');
    const ignore = await cadence(r, '--contre', 'main');
    expect(ignore.code).toBe(1);
    expect(ignore.sortie).toContain('.prettierignore (nouveau)');
  });
});

describe('L1070 — ruff format joué tel que détecté (faux ruff sur le PATH)', () => {
  it('pyproject.toml [tool.ruff] : « ruff format --check --no-cache . » ; l\'existant gelé passe, un fichier ajouté mal formaté rougit', async () => {
    const r = tempDir();
    const bin = tempDir();
    writeFileSync(join(bin, 'ruff'), `#!/bin/sh
[ "$*" = "format --check --no-cache ." ] || { echo "arguments inattendus : $*" >&2; exit 9; }
n=0; for f in $(git ls-files -co --exclude-standard '*.py'); do grep -q MAL "$f" && { echo "Would reformat: $f"; n=1; }; done
exit $n
`);
    chmodSync(join(bin, 'ruff'), 0o755);
    git(r, 'init', '-q', '-b', 'main');
    writeFileSync(join(r, 'cadence.yaml'), 'analyse:\n  - name: lint\n    command: echo []\n    format: ruff-json\n');
    writeFileSync(join(r, 'pyproject.toml'), '[project]\nname = "p"\n\n[tool.ruff]\nline-length = 100\n');
    writeFileSync(join(r, 'vieux.py'), 'x=1 # MAL\n');
    const avant = process.env.PATH;
    process.env.PATH = `${bin}${delimiter}${avant}`;
    try {
      expect((await cadence(r, '--init')).code).toBe(0);
      expect(JSON.parse(readFileSync(join(r, '.cadence/analyse/format-ruff.json'), 'utf8'))).toEqual({ 'vieux.py|format': 1 });
      git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base'); git(r, 'checkout', '-qb', 'lot');
      expect((await cadence(r, '--contre', 'main')).code).toBe(0);
      writeFileSync(join(r, 'neuf.py'), 'y=2 # MAL\n');
      const rouge = await cadence(r, '--contre', 'main');
      expect([rouge.code, rouge.sortie.includes('neuf.py|format : 0 → 1')]).toEqual([1, true]);
    } finally {
      process.env.PATH = avant;
    }
  });
});
