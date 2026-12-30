import { describe, expect, it } from 'vitest';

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
