import { describe, expect, it } from 'vitest';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { spawnSync } from 'node:child_process';
import { takeSnapshot } from '../src/orchestrate/snapshot.js';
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

describe('(L61/t2) node_modules de l\'instantané : là où les dépendances se résolvent', () => {
  it('installation npx ou locale : yaml vit hors du paquet, dans un node_modules parent → c\'est celui-là qui est lié', () => {
    const outer = tempDir();
    fakeYaml(join(outer, 'node_modules'));
    const pkg = join(outer, 'node_modules/@sylad/cadence');
    mkdirSync(join(pkg, 'bin'), { recursive: true });
    writeFileSync(join(pkg, 'bin/cadence.js'), '// bin\n');
    writeFileSync(join(pkg, 'package.json'), '{"name":"@sylad/cadence"}\n');
    const tool = takeSnapshot(join(tempDir(), 'wave'), pkg);
    expect(lstatSync(join(tool, 'node_modules')).isSymbolicLink()).toBe(true);
    expect(realpathSync(join(tool, 'node_modules'))).toBe(realpathSync(join(outer, 'node_modules')));
    expect(existsSync(join(tool, 'node_modules/yaml/package.json'))).toBe(true);
  });
});

describe('(L61/t4) raf et cadence de l\'instantané', () => {
  it('<vague>/tool/bin a des entrées exécutables raf et cadence qui lancent bin/*.js de la copie', () => {
    const wave = join(tempDir(), 'wave');
    const tool = takeSnapshot(wave, fakePackage());
    for (const n of ['raf', 'cadence']) {
      const r = spawnSync(join(tool, 'bin', n), ['commits', 'L1'], { encoding: 'utf8' });
      expect(r.stdout.trim(), n).toBe(`${n}-copie commits L1`);
    }
    // l'entrée appelle la copie, pas le paquet d'origine
    writeFileSync(join(tool, 'bin/raf.js'), "#!/usr/bin/env node\nconsole.log('modifiee');\n");
    expect(spawnSync(join(tool, 'bin/raf'), [], { encoding: 'utf8' }).stdout.trim()).toBe('modifiee');
  });
});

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
    // pas une relecture partielle : le fichier nommé est celui que resolveModulesDir (src/orchestrate/snapshot.ts) trouverait.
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
