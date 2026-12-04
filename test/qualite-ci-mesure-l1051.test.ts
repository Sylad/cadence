// L1051 r2 : la CI crédite la hausse de base d'un lot de config seulement si elle est la mesure exacte de l'arbre au sommet du lot (haussesDeConfig,
// ref.mesureA = mesurerAuCommit). Ici le vrai lot de config de main qui a relevé la base, L994 (sonarjs 4, vitest 4, knip.json ; L1045 a changé knip.json
// et .jscpd.json sans toucher la base) : son sommet d79ce28d, mesuré dans un worktree jetable avec les outils d'aujourd'hui, est sa base, clé par clé.
// Une montée d'outil (ESLint, sonarjs, knip, jscpd) faite plus tard par un autre lot de config peut faire différer cette mesure : viser alors ce lot-là.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ecartsALaMesure } from '../scripts/lot-de-config.mjs';
import { BASELINE, lireRef } from '../scripts/qualite.mjs';
import { lancer, PAR_MESURE_QUALITE_MS } from './helpers.js';

const RACINE = join(import.meta.dirname, '..');
const SOMMET_L994 = 'd79ce28d577';
/**
 * L1063 : les worktrees du dépôt sous `dossier`, et eux seuls. Un run ou une porte concurrents créent et retirent les leurs pendant le cas ;
 * comparer la liste entière de `git worktree list` le faisait rougir. Le worktree jetable de mesurerAuCommit naît sous tmpdir(), donc sous le TMPDIR propre au cas.
 */
const worktreesSous = (racine: string, dossier: string) => execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: racine, encoding: 'utf8' })
  .split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length)).filter((w) => w.startsWith(dossier + sep)).sort();
/** Un TMPDIR propre au cas (chemin réel, comme git l'écrit), retiré après `corps`. */
async function avecTmpdir<T>(corps: (dossier: string) => T | Promise<T>): Promise<T> {
  const dossier = realpathSync(mkdtempSync(join(tmpdir(), 'l1051-tmpdir-')));
  try { return await corps(dossier); } finally { rmSync(dossier, { recursive: true, force: true }); }
}
/**
 * L1052 (porte rouge : délai de 120 s dépassé, rejoué seul compris) : ce test mesure deux fois le dépôt entier, pas un petit dépôt de test.
 * Une telle mesure prend 11,5 s sur une machine libre (12 cœurs, 03-12), environ 7 fois les ≈ 1,7 s d'une mesure de PAR_MESURE_QUALITE_MS : son délai
 * se compte donc en mesures du dépôt, chacune 7 mesures de petit dépôt. Elles sont prises dans un processus fils attendu sans bloquer le worker
 * (même raison que mesurerHors, L1000 : un test synchrone de plus de 60 s fait expirer « onTaskUpdate »), l'une après l'autre (un seul git worktree à la fois).
 */
const PAR_MESURE_DU_DEPOT_MS = 7 * PAR_MESURE_QUALITE_MS;
async function mesuresAuxCommits(commits: string[], tmp: string): Promise<Record<string, number>[]> {
  const code = `import { lireRef } from ${JSON.stringify(pathToFileURL(join(RACINE, 'scripts', 'qualite.mjs')).href)};
const ref = lireRef(process.cwd(), ${JSON.stringify(`${SOMMET_L994}~4`)}, { plage: true });
process.stdout.write(JSON.stringify(${JSON.stringify(commits)}.map((c) => ref.mesureA(c))));`;
  const r = await lancer(process.execPath, ['--input-type=module', '-e', code], { cwd: RACINE, env: { ...process.env, TMPDIR: tmp } });
  if (r.status !== 0) throw new Error(`mesureA a échoué (code ${r.status}) : ${r.stderr}`);
  return JSON.parse(r.stdout) as Record<string, number>[];
}

describe('L1051 r2 — le vrai lot de config de main, mesuré à son sommet', () => {
  it('L994 : la base de son sommet est la mesure de son arbre ; le worktree jetable est retiré', async () => {
    const present = spawnSync('git', ['cat-file', '-e', `${SOMMET_L994}^{commit}`], { cwd: RACINE }).status === 0;
    expect(present, `${SOMMET_L994} absent : clone superficiel ? (la CI clone avec fetch-depth: 0)`).toBe(true);
    const ref = lireRef(RACINE, `${SOMMET_L994}~4`, { plage: true });
    const { mesures: [mesure, mesureAvant], restes } = await avecTmpdir(async (tmp) => {
      const avant = worktreesSous(RACINE, tmp);
      const mesures = await mesuresAuxCommits([SOMMET_L994, `${SOMMET_L994}^`], tmp);
      return { mesures, restes: { avant, apres: worktreesSous(RACINE, tmp) } };
    });
    expect(restes).toEqual({ avant: [], apres: [] });
    const base = JSON.parse(ref.contenuA!(SOMMET_L994, BASELINE)!);
    expect(Object.keys(mesure).length).toBeGreaterThan(500);
    expect(ecartsALaMesure(base, mesure)).toEqual([]);
    // l'autre côté : le commit d'avant (db67d213, base écrite avant le rebase sur main) n'est PAS sa mesure — register.tsx de L996 compte
    const ecarts = ecartsALaMesure(JSON.parse(ref.contenuA!(`${SOMMET_L994}^`, BASELINE)!), mesureAvant);
    expect(ecarts.map((e) => e.cle)).toEqual(['eslint|plugins/cadence-hud/hooks/register.tsx|max-lines-per-function|total', 'eslint|plugins/cadence-hud/hooks/register.tsx|max-lines|total']);
  }, 3 * PAR_MESURE_DU_DEPOT_MS);

  it('un commit introuvable : erreur qui le nomme, aucun worktree laissé', async () => {
    const ref = lireRef(RACINE, 'HEAD', { plage: true });
    await avecTmpdir((tmp) => {
      const ancien = process.env.TMPDIR;
      process.env.TMPDIR = tmp;
      try {
        expect(tmpdir()).toBe(tmp);
        expect(() => ref.mesureA!('0123456789abcdef0123456789abcdef01234567')).toThrow(/l'arbre du commit 0123456789abcdef0123456789abcdef01234567 ne s'extrait pas/);
      } finally {
        if (ancien === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = ancien;
      }
      expect(worktreesSous(RACINE, tmp)).toEqual([]);
    });
  });

  it('L1063 : un worktree étranger créé pendant le cas ne compte pas, un worktree laissé sous le TMPDIR du cas compte', async () => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: RACINE, encoding: 'utf8', stdio: 'pipe' });
    await avecTmpdir(async (tmp) => {
      const avant = worktreesSous(RACINE, tmp);
      await avecTmpdir((ailleurs) => { // un run concurrent : son worktree naît et vit hors du TMPDIR du cas
        const etranger = join(ailleurs, 'etranger');
        git('worktree', 'add', '--detach', etranger, 'HEAD');
        try {
          expect(execFileSync('git', ['worktree', 'list'], { cwd: RACINE, encoding: 'utf8' })).toContain(etranger);
          expect(worktreesSous(RACINE, tmp)).toEqual(avant);
        } finally { git('worktree', 'remove', '--force', etranger); }
      });
      const laisse = join(tmp, 'qualite-commit-x', 'arbre'); // le worktree jetable du cas, s'il n'était pas retiré
      git('worktree', 'add', '--detach', laisse, 'HEAD');
      try {
        expect(worktreesSous(RACINE, tmp)).toEqual([laisse]);
      } finally { git('worktree', 'remove', '--force', laisse); git('worktree', 'prune'); }
      expect(worktreesSous(RACINE, tmp)).toEqual(avant);
    });
  }, 4 * PAR_MESURE_QUALITE_MS);

  it('sans --plage, la porte ne mesure aucun commit (mesureA absent)', () => {
    expect(lireRef(RACINE, 'HEAD').mesureA).toBeUndefined();
  });
});
