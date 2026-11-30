import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanupTempDirs } from './helpers.js';

afterEach(cleanupTempDirs);

describe('L639 — ce qui ne change pas (R9, R11)', () => {

  it('R11 — les pages docs/remote-gate.md, orchestrate-gate.md et config.md mentionnent gate.overflow et gardent le sens de host (la porte est jouée sur l\'hôte)', () => {
    for (const page of ['remote-gate.md', 'orchestrate-gate.md', 'config.md']) {
      const text = readFileSync(join(__dirname, '..', 'docs', page), 'utf8');
      expect(text, page).toContain('gate.overflow');
      expect(text, page).toMatch(/gate\.host.{0,80}the gate is played on the host/s);
    }
  });
});
