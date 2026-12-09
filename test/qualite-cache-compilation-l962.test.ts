import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mesurer } from '../scripts/qualite.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

// L962 : le bin d'ESLint active le cache de compilation de Node, rangé par chemin de module dans /tmp/node-compile-cache ; chaque worktree de run
// (chemin neuf) y ajoutait ~6 500 fichiers, 551 370 le 09-12 : /tmp à court d'inodes, porte rouge sur ENOSPC. qualite.mjs lance ses outils sans ce cache.
describe('L962 : la mesure de qualité ne remplit plus le cache de compilation de Node', () => {
  it('ESLint, knip et jscpd sont lancés avec NODE_DISABLE_COMPILE_CACHE=1, même quand l appelant ne l a pas', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'package.json'), '{"name":"p"}');
    mkdirSync(join(dir, 'node_modules/eslint/bin'), { recursive: true });
    // Un faux ESLint qui dit sur stderr ce qu'il a reçu et sort en 2 : mesurer le refuse et cite stderr.
    writeFileSync(join(dir, 'node_modules/eslint/bin/eslint.js'), 'process.stderr.write(`cache=${process.env.NODE_DISABLE_COMPILE_CACHE}`); process.exit(2);\n');
    const avant = process.env.NODE_DISABLE_COMPILE_CACHE;
    delete process.env.NODE_DISABLE_COMPILE_CACHE; // global-setup le pose pour les workers : sans ça, le test passerait sans la correction
    try {
      expect(() => mesurer(dir)).toThrow(/cache=1/);
    } finally {
      if (avant !== undefined) process.env.NODE_DISABLE_COMPILE_CACHE = avant;
    }
  });
});
