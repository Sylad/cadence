// L854 : verify --gate ne reprend plus le verdict qu'une vague a enregistré (L397, L652 retirés avec les vagues) ; la porte est jouée au sha.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs } from './helpers.js';
import { porte, porteJouee, PLAN } from './gate-sans-reprise.js';

afterEach(cleanupTempDirs);

describe('L854 — une vague verte enregistrée au même sha ne dispense pas de la porte', () => {
  it('R1 — même sha, même arbre, build et tests verts enregistrés dans le dépôt, son parent et deux niveaux au-dessus : la porte est jouée, code 0', async () => {
    const r = await porte();
    expect(r.code).toBe(0);
    porteJouee(r);
    expect(r.text).not.toContain('2026-11-03-083');
  });
  it('R2 — tests rouges au sha alors que la vague les a enregistrés verts : la porte est rouge', async () => {
    const r = await porte({ testsCode: 3 });
    expect(r.code).not.toBe(0);
    expect(r.log).toBe('build\ntests\n');
  });
});
