// L854 : bords de l'ancienne reprise sous commit de plan (L482) — aucun ne fait plus reprendre un verdict.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs } from './helpers.js';
import { porte, porteJouee, PLAN } from './gate-sans-reprise.js';

afterEach(cleanupTempDirs);

describe('L854 — bords : deux commits de plan empilés, lecteurs hors tests', () => {
  it('E1 — deux commits de plan empilés au-dessus du sha enregistré : porte jouée', async () => {
    porteJouee(await porte({ planCommits: 2 }));
  });
  it('E2 — le plan cité seulement dans docs/ et un .md (ancien cas de verdict repris) : porte jouée', async () => {
    porteJouee(await porte({ planCommits: 1, files: { 'docs/feuille.md': PLAN, 'NOTES.md': PLAN } }));
  });
  it('E3 — aucun commit de plan, le sha est celui que la vague a enregistré : porte jouée', async () => {
    const r = await porte();
    expect(r.sha).toBe(r.recorded);
    porteJouee(r);
  });
});
