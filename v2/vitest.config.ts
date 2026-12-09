import { defineConfig } from 'vitest/config';

// L960 : Node ≥ 22.1 lancé par npm garde un cache de compilation dans /tmp/node-compile-cache, jamais vidé (550 000 fichiers le 09-12, inodes du
// tmpfs épuisés, porte en ENOSPC) : coupé pour les tests de v2 et leurs enfants, comme le fait test/global-setup.ts de la racine.
process.env.NODE_DISABLE_COMPILE_CACHE = '1';

export default defineConfig({
  esbuild: { tsconfigRaw: '{}' },
  test: { include: ['test/**/*.test.ts'], setupFiles: ['test/setup-home.ts'], testTimeout: 30_000 },
});
