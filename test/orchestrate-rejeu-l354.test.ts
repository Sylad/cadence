import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { replayFile, replayRanFile, shellArg } from '../src/orchestrate/workers.js';
import { readOrchestrateConfig } from '../src/config.js';
import { tempDir } from './helpers.js';

describe('L354 R4 — avec orchestrate.testReplay, un test rouge de la porte est rejoué seul avant d\'être compté', () => {
  const LOG = () => join(tempDir(), 'rejeux.log');
  /** Rouge dans la suite entière, `f` rejoué avec un fichier : `ALONE` décide (« vert » ou « rouge »). */
  const gate = (log: string, alone: 'vert' | 'rouge') =>
    `f() { [ -f a.txt ] || exit 0; if [ -n "$1" ]; then echo "$@" >> ${log}; echo " ✓ $@"; ${alone === 'vert' ? 'exit 0' : 'echo " FAIL  test/a.test.ts > charge"; exit 1'}; fi; echo " FAIL  test/a.test.ts > charge"; echo " FAIL  test/b.test.ts > autre"; exit 1; }; f`;
  it('R4 — les cibles de rejeu : fichier de vitest (« fichier > suite > test ») et de pytest (« fichier::test »), rien pour un nom sans fichier', () => {
    expect(replayFile('test/a.test.ts > suite > cas')).toBe('test/a.test.ts');
    expect(replayFile('tests/test_a.py::test_x[1-2]')).toBe('tests/test_a.py');
    expect(replayFile('cas sans fichier')).toBeNull();
    expect(replayFile('a > b')).toBeNull();
    expect(replayFile('test/a.test.ts > suite > cas::x')).toBe('test/a.test.ts'); // « :: » dans le titre d'un test vitest : le premier séparateur borne le chemin
    expect(replayFile('tests/test_a.py::test_x[a > b]')).toBe('tests/test_a.py'); // « > » dans l'identifiant d'un paramètre pytest
    expect(replayFile('src/a.test.ts')).toBe('src/a.test.ts'); // jest : « FAIL src/a.test.ts », le fichier seul
    expect(replayFile('Suite › charge')).toBeNull(); // jest : « ● Suite › test », sans fichier (rattaché aux FAIL fichier de la sortie par le rejeu)
  });
  it('R4 — espace de travail vitest : le préfixe « |projet| » n\'est pas une partie du chemin à rejouer', () => {
    expect(replayFile('|pa|  src/a.test.js > casse')).toBe('src/a.test.js');
    expect(replayFile('|pa| src/a.test.js > suite > casse')).toBe('src/a.test.js');
  });
  it('R4 — un chemin à espaces ou caractères de shell est quoté pour le rejeu', () => {
    expect(shellArg('test/a.test.ts')).toBe('test/a.test.ts');
    expect(shellArg("test/a b's.test.ts")).toBe("'test/a b'\\''s.test.ts'");
  });
});

describe('L354 R2 — la clé orchestrate.testReplay', () => {
  const read = (yaml: string) => {
    const f = join(tempDir(), 'cadence.yaml');
    writeFileSync(f, yaml);
    return readOrchestrateConfig(f);
  };
  it('R2 — lue telle quelle quand elle contient {files}', () => {
    expect(read('orchestrate:\n  testReplay: "npx vitest run --maxWorkers=$CADENCE_TEST_WORKERS --minWorkers=1 {files}"\n').testReplay).toBe('npx vitest run --maxWorkers=$CADENCE_TEST_WORKERS --minWorkers=1 {files}');
  });
  it('R2 — absente par défaut', () => {
    expect(read('orchestrate:\n  test: npm test\n').testReplay).toBeUndefined();
  });
  it('R2 — refusée sans {files} (une commande qui rejouerait la suite entière) ou vide', () => {
    expect(() => read('orchestrate:\n  testReplay: npx vitest run\n')).toThrow(/testReplay.*\{files\}/);
    expect(() => read('orchestrate:\n  testReplay: " "\n')).toThrow(/testReplay/);
  });
  it('R2 — refusée quand orchestrate.test est une porte composée (&&, ||, sous-shell) : le rejeu seul ne vaut que pour un lanceur unique', () => {
    for (const test of ['cd front && npx vitest run && cd ../back && npx vitest run', 'npm run front || npm run back', '(cd front; npx vitest run)', 'npx vitest run $(echo a)']) {
      expect(() => read(`orchestrate:\n  test: ${JSON.stringify(test)}\n  testReplay: "npx vitest run {files}"\n`)).toThrow(/testReplay.*porte composée/);
    }
    expect(read('orchestrate:\n  test: "npx vitest run"\n  testReplay: "npx vitest run {files}"\n').testReplay).toBe('npx vitest run {files}');
    expect(read('orchestrate:\n  test: "cd front && npx vitest run"\n').test).toBe('cd front && npx vitest run'); // sans testReplay, une porte composée reste permise
  });
});

describe('L354 R4 — le fichier rejoué doit figurer dans la sortie du rejeu, pas dans l\'écho de sa commande', () => {
  it('R4 — le fichier est un chemin entier d\'une ligne du lanceur : pas une fin d\'un autre chemin, pas une ligne d\'écho de npm, pnpm ou yarn', () => {
    expect(replayRanFile(' ✓ src/a.test.ts (3 tests) 12ms\n', 'src/a.test.ts')).toBe(true);
    expect(replayRanFile('PASS src/a.test.ts (6.21 s)\n', 'src/a.test.ts')).toBe(true);
    expect(replayRanFile(' ✓ |pa|  src/a.test.ts (1 test)\n', 'src/a.test.ts')).toBe(true);
    expect(replayRanFile('tests/test_a.py::test_x PASSED\n', 'tests/test_a.py')).toBe(true);
    expect(replayRanFile(' ✓ src/a.test.ts (3 tests)\n', 'a.test.ts')).toBe(false); // une fin de chemin n'est pas le fichier
    expect(replayRanFile(' ✓ src/a.test.ts.bak (3 tests)\n', 'src/a.test.ts')).toBe(false);
    expect(replayRanFile('npm notice run node t.js src/a.test.ts src/b.test.ts\n', 'src/b.test.ts')).toBe(false);
    expect(replayRanFile('> demo@1.0.0 test\n> vitest run src/a.test.ts\n', 'src/a.test.ts')).toBe(false);
    expect(replayRanFile('$ vitest run src/a.test.ts\n', 'src/a.test.ts')).toBe(false);
    expect(replayRanFile('npm warn config src/a.test.ts\nnpm ERR! src/a.test.ts\n', 'src/a.test.ts')).toBe(false);
    expect(replayRanFile('\u001b[32m ✓ \u001b[0msrc/a.test.ts\n', 'src/a.test.ts')).toBe(true);
  });
});
