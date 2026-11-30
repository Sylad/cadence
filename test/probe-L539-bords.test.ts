import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { refDepartLot } from '../scripts/qualite.mjs';

describe('L539 — versions de la 1.42.1 alignées', () => {
  it('package.json, plugin.json, marketplace.json, lock et CHANGELOG disent la même version', async () => {
    const { readFileSync } = await import('node:fs');
    const j = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
    const v = j('package.json').version;
    expect(j('.claude-plugin/plugin.json').version).toBe(v);
    expect(j('.claude-plugin/marketplace.json').plugins[0].version).toBe(v);
    expect(j('package-lock.json').version).toBe(v);
    expect(j('package-lock.json').packages[''].version).toBe(v);
    expect(/^## \[(\d[^\]]*)\]/m.exec(readFileSync('CHANGELOG.md', 'utf8'))![1]).toBe(v);
  });
});

describe('L539 — cliquet contre origin/main', () => {
  it('node scripts/qualite.mjs --contre origin/main passe (comme tests.yml)', () => {
    // L645 : origin/main en retard sur main (vague en cours) donnerait un faux refus ; le départ du lot est alors main
    const r = execFileSync('node', ['scripts/qualite.mjs', '--contre', refDepartLot(process.cwd())], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    expect(r).toBeTypeOf('string');
  }, 300000);
});
