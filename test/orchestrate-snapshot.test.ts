import { describe, expect, it } from 'vitest';
import { chmodSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { AGENTS_DIR } from '../src/skills.js';
import { tempDir } from './helpers.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Un faux paquet : de quoi voir ce que l'instantané copie, et un gabarit de revue qu'on pourra modifier. */
function fakePackage(): string {
  const pkg = tempDir();
  mkdirSync(join(pkg, 'bin'));
  for (const n of ['cadence', 'raf']) {
    writeFileSync(join(pkg, `bin/${n}.js`), `#!/usr/bin/env node\nconsole.log('${n}-copie', process.argv.slice(2).join(' '));\n`);
    chmodSync(join(pkg, `bin/${n}.js`), 0o755);
  }
  mkdirSync(join(pkg, 'dist'));
  writeFileSync(join(pkg, 'dist/cli.js'), '// v1\n');
  cpSync(join(ROOT, 'templates'), join(pkg, 'templates'), { recursive: true });
  cpSync(AGENTS_DIR, join(pkg, 'agents'), { recursive: true });
  mkdirSync(join(pkg, 'skills'));
  mkdirSync(join(pkg, 'scripts'));
  for (const n of ['qualite.mjs', 'qualite.d.mts']) writeFileSync(join(pkg, 'scripts', n), `// ${n}\n`);
  writeFileSync(join(pkg, 'package.json'), '{"name":"x"}\n');
  fakeYaml(join(pkg, 'node_modules'));
  return pkg;
}

/** De quoi faire résoudre `yaml` : un faux module dans `modules`. */
function fakeYaml(modules: string) {
  mkdirSync(join(modules, 'yaml'), { recursive: true });
  writeFileSync(join(modules, 'yaml/package.json'), '{"name":"yaml","main":"index.js"}\n');
  writeFileSync(join(modules, 'yaml/index.js'), 'module.exports = {};\n');
}

describe('L355 — hermétique à l\'environnement de la session qui lance la suite', () => {
  it('R1 — un paquet sans node_modules ne résout pas « yaml » même si le shell appelant pose NODE_PATH', () => {
    const lone = tempDir();
    writeFileSync(join(lone, 'package.json'), '{"name":"x"}\n');
    expect(() => createRequire(join(lone, 'package.json')).resolve('yaml')).toThrow();
  });

  it('R2 — un paquet jetable de la racine privée ne résout pas « yaml », d\'où qu\'il vienne : sinon l\'échec nomme le fichier qui le fournit', () => {
    const lone = tempDir();
    writeFileSync(join(lone, 'package.json'), '{"name":"x"}\n');
    // La résolution de Node elle-même (node_modules des dossiers parents, NODE_PATH, ~/.node_modules, ~/.node_libraries, <prefix>/lib/node),
    // pas une relecture partielle : le fichier nommé est celui que Node lui-même résoudrait.
    let found: string | undefined;
    try {
      found = createRequire(join(lone, 'package.json')).resolve('yaml');
    } catch {
      // attendu : rien ne fournit yaml
    }
    const globalPaths = (createRequire(import.meta.url)('node:module') as { globalPaths: string[] }).globalPaths;
    expect(found, `« yaml » se résout depuis ${lone} : ${found} (NODE_PATH=${process.env.NODE_PATH ?? ''}, HOME=${process.env.HOME ?? ''}, node ${process.version} ${process.execPath}, chemins globaux : ${globalPaths.join(', ')})`).toBeUndefined();
  });
});
