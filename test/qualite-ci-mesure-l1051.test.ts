// L1051 r2 : la CI crédite la hausse de base d'un lot de config seulement si elle est la mesure exacte de l'arbre au sommet du lot (haussesDeConfig,
// ref.mesureA = mesurerAuCommit). Ici le vrai lot de config de main qui a relevé la base, L994 (sonarjs 4, vitest 4, knip.json ; L1045 a changé knip.json
// et .jscpd.json sans toucher la base) : son sommet d79ce28d, mesuré dans un worktree jetable avec les outils d'aujourd'hui, est sa base, clé par clé.
// Une montée d'outil (ESLint, sonarjs, knip, jscpd) faite plus tard par un autre lot de config peut faire différer cette mesure : viser alors ce lot-là.
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ecartsALaMesure } from '../scripts/lot-de-config.mjs';
import { BASELINE, lireRef } from '../scripts/qualite.mjs';
import { PAR_MESURE_QUALITE_MS } from './helpers.js';

const RACINE = join(import.meta.dirname, '..');
const SOMMET_L994 = 'd79ce28d577';
const worktrees = () => execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: RACINE, encoding: 'utf8' });

describe('L1051 r2 — le vrai lot de config de main, mesuré à son sommet', () => {
  it('L994 : la base de son sommet est la mesure de son arbre ; le worktree jetable est retiré', () => {
    const present = spawnSync('git', ['cat-file', '-e', `${SOMMET_L994}^{commit}`], { cwd: RACINE }).status === 0;
    expect(present, `${SOMMET_L994} absent : clone superficiel ? (la CI clone avec fetch-depth: 0)`).toBe(true);
    const avant = worktrees();
    const ref = lireRef(RACINE, `${SOMMET_L994}~4`, { plage: true });
    const mesure = ref.mesureA!(SOMMET_L994);
    const base = JSON.parse(ref.contenuA!(SOMMET_L994, BASELINE)!);
    expect(Object.keys(mesure).length).toBeGreaterThan(500);
    expect(ecartsALaMesure(base, mesure)).toEqual([]);
    expect(worktrees()).toBe(avant);
    // l'autre côté : le commit d'avant (db67d213, base écrite avant le rebase sur main) n'est PAS sa mesure — register.tsx de L996 compte
    const ecarts = ecartsALaMesure(JSON.parse(ref.contenuA!(`${SOMMET_L994}^`, BASELINE)!), ref.mesureA!(`${SOMMET_L994}^`));
    expect(ecarts.map((e) => e.cle)).toEqual(['eslint|plugins/cadence-hud/hooks/register.tsx|max-lines-per-function|total', 'eslint|plugins/cadence-hud/hooks/register.tsx|max-lines|total']);
  }, 3 * PAR_MESURE_QUALITE_MS);

  it('un commit introuvable : erreur qui le nomme, aucun worktree laissé', () => {
    const avant = worktrees();
    const ref = lireRef(RACINE, 'HEAD', { plage: true });
    expect(() => ref.mesureA!('0123456789abcdef0123456789abcdef01234567')).toThrow(/l'arbre du commit 0123456789abcdef0123456789abcdef01234567 ne s'extrait pas/);
    expect(worktrees()).toBe(avant);
  });

  it('sans --plage, la porte ne mesure aucun commit (mesureA absent)', () => {
    expect(lireRef(RACINE, 'HEAD').mesureA).toBeUndefined();
  });
});
