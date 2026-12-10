import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { perimetres } from '../scripts/qualite.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

// L1046 (suite de L1045) : le `!` final d'un motif de knip.json le marque pour `knip --production` ; globSync le lisait
// comme un caractère du nom, et le périmètre de la directive knip-tag perdait src/, scripts/ et bin/.
describe('L1046 — périmètre knip-tag et motifs de production', () => {
  const depot = (knip: object) => {
    const dir = tempDir();
    for (const d of ['src', 'scripts', 'test', 'plugins']) mkdirSync(join(dir, d));
    for (const f of ['src/a.ts', 'scripts/b.mjs', 'test/c.test.ts', 'plugins/d.ts']) writeFileSync(join(dir, f), '');
    writeFileSync(join(dir, 'knip.json'), JSON.stringify(knip));
    return [...perimetres(dir, [], {})['knip-tag']].sort();
  };

  it('un motif `project` suffixé de `!` compte ses fichiers, comme sans le suffixe', () => {
    const attendu = ['scripts/b.mjs', 'src/a.ts', 'test/c.test.ts'];
    expect(depot({ project: ['src/**/*.ts', 'scripts/*.mjs', 'test/**/*.ts'] })).toEqual(attendu);
    expect(depot({ project: ['src/**/*.ts!', 'scripts/*.mjs!', 'test/**/*.ts'] })).toEqual(attendu);
  });

  it('un motif `ignore` suffixé de `!` exclut toujours ses fichiers', () => {
    expect(depot({ project: ['**/*.ts!'], ignore: ['plugins/**!'] })).toEqual(['src/a.ts', 'test/c.test.ts']);
  });
});
