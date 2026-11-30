// L854 : la détection d'un lecteur du plan (L482) est retirée avec la reprise ; un test qui cite le plan ne change plus rien à la porte.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs } from './helpers.js';
import { porte, porteJouee, PLAN } from './gate-sans-reprise.js';

afterEach(cleanupTempDirs);

describe('L854 — un test qui cite le plan : la porte est jouée en entier, sans note', () => {
  it('R1 — test lecteur du plan, readsPlan absent, commit de plan au-dessus : porte jouée, aucune note « readsPlan absent »', async () => {
    const r = await porte({ planCommits: 1, files: { 'test/plan-page.test.ts': `readFileSync('${PLAN}')\n` } });
    expect(r.code).toBe(0);
    porteJouee(r);
  });
});
