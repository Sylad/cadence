import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { lancer } from '../scripts/qualite.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

// Porte de L851 (30-11) : `eslint/bin/eslint.js a échoué (code null, tué par SIGSEGV)` dans probe-L485, sous la charge de la suite
// complète ; rejoué seul, vert 3 fois sur 3. Un outil tué par un signal n'a rien mesuré : il est rejoué une fois. Un code de sortie
// refusé reste un échec immédiat, et un second plantage aussi : jamais « zéro défaut » sans mesure.

/** Un faux outil sous node_modules/faux/bin.js : il compte ses appels et, aux appels de `plantages`, se tue par `signal`. */
function outil(plantages: number[], signal = 'SIGSEGV', code = 0): { racine: string; appels: () => number } {
  const racine = tempDir();
  mkdirSync(join(racine, 'node_modules', 'faux'), { recursive: true });
  const compteur = join(racine, 'appels');
  writeFileSync(
    join(racine, 'node_modules', 'faux', 'bin.js'),
    `const fs = require('node:fs'); const f = ${JSON.stringify(compteur)};
const n = (fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0) + 1; fs.writeFileSync(f, String(n));
if (${JSON.stringify(plantages)}.includes(n)) process.kill(process.pid, ${JSON.stringify(signal)});
else { process.stdout.write('[]'); process.exit(${code}); }\n`,
  );
  return { racine, appels: () => (existsSync(compteur) ? Number(readFileSync(compteur, 'utf8')) : 0) };
}

describe('qualite.mjs : un outil tué par un signal est rejoué une fois (L851)', () => {
  it('tué par SIGSEGV au premier appel, il répond au second : sa sortie est rendue', () => {
    const o = outil([1]);
    expect(lancer(o.racine, 'faux/bin.js', [], [0, 1])).toBe('[]');
    expect(o.appels()).toBe(2);
  });

  it('tué deux fois : échec qui nomme le signal, pas de troisième essai', () => {
    const o = outil([1, 2], 'SIGKILL');
    expect(() => lancer(o.racine, 'faux/bin.js', [], [0, 1])).toThrow(/faux\/bin\.js a échoué \(code null, tué par SIGKILL\)/);
    expect(o.appels()).toBe(2);
  });

  it('un code de sortie refusé échoue tout de suite, sans second essai', () => {
    const o = outil([], 'SIGSEGV', 2);
    expect(() => lancer(o.racine, 'faux/bin.js', [], [0, 1])).toThrow(/faux\/bin\.js a échoué \(code 2\)/);
    expect(o.appels()).toBe(1);
  });
});
