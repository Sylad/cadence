import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// L627 : `cadence inspect` répond depuis le binaire publié, pas seulement par `run()` (la liste blanche de bin/cadence.js est complète) ;
// le lancement par le binaire est dans test/inspect-runs-l854.test.ts depuis L854.

describe('cadence inspect depuis le binaire (L627)', () => {
  it('R6 — chaque outil « cadence <outil> » de l\'aide est dans la liste blanche de bin/cadence.js', () => {
    const help = readFileSync(join(import.meta.dirname, '../src/cli.ts'), 'utf8');
    const tools = [...new Set([...help.matchAll(/^  cadence ([a-z-]+)/gm)].map((m) => m[1]!))];
    const source = readFileSync(join(import.meta.dirname, '../bin/cadence.js'), 'utf8');
    const whitelist = [...source.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]!);
    expect(tools.length).toBeGreaterThan(5);
    expect(tools.filter((t) => !whitelist.includes(t))).toEqual([]);
  });
});
