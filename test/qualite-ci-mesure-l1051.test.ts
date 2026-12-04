// L1051 r2 : la CI crédite la hausse de base d'un lot de config seulement si elle est la mesure exacte de l'arbre au sommet du lot (haussesDeConfig,
// ref.mesureA = mesurerAuCommit). Ici le vrai lot de config de main qui a relevé la base, L994 (sonarjs 4, vitest 4, knip.json ; L1045 a changé knip.json
// et .jscpd.json sans toucher la base) : son sommet d79ce28d, mesuré dans un worktree jetable avec les outils d'aujourd'hui, est sa base, clé par clé.
// Une montée d'outil (ESLint, sonarjs, knip, jscpd) faite plus tard par un autre lot de config peut faire différer cette mesure : viser alors ce lot-là.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ecartsALaMesure } from '../scripts/lot-de-config.mjs';
import { BASELINE, lireRef } from '../scripts/qualite.mjs';
import { cleanupTempDirs, commit, gitRepo, lancer, PAR_MESURE_QUALITE_MS, tempDir } from './helpers.js';

const RACINE = join(import.meta.dirname, '..');
const SOMMET_L994 = 'd79ce28d577';
/**
 * Les worktrees de cette suite : ceux du dépôt dont le chemin est sous sa racine temporaire privée (TMPDIR de test/global-setup.ts), où mesurerAuCommit crée
 * le sien. Le .git est commun à l'arbre principal et à tous les worktrees de run : la porte d'un autre run qui joue ce test au même moment y ajoute son
 * worktree jetable, et main y avance (porte rouge du 04-12, L1059) ; la liste entière jugeait ces processus-là, pas celui-ci.
 */
const worktreesSous = (depot: string, racine: string) => execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: depot, encoding: 'utf8' }).split('\n\n')
  // git affiche le chemin réel : une racine qui passe par un lien symbolique (macOS : /var → /private/var) ne filtrerait plus rien sans realpathSync
  .filter((bloc) => bloc.startsWith(`worktree ${realpathSync(racine)}/`)).join('\n\n');
const worktrees = () => worktreesSous(RACINE, tmpdir());
/**
 * L1052 (porte rouge : délai de 120 s dépassé, rejoué seul compris) : ce test mesure deux fois le dépôt entier, pas un petit dépôt de test.
 * Une telle mesure prend 11,5 s sur une machine libre (12 cœurs, 03-12), environ 7 fois les ≈ 1,7 s d'une mesure de PAR_MESURE_QUALITE_MS : son délai
 * se compte donc en mesures du dépôt, chacune 7 mesures de petit dépôt. Elles sont prises dans un processus fils attendu sans bloquer le worker
 * (même raison que mesurerHors, L1000 : un test synchrone de plus de 60 s fait expirer « onTaskUpdate »), l'une après l'autre (un seul git worktree à la fois).
 */
const PAR_MESURE_DU_DEPOT_MS = 7 * PAR_MESURE_QUALITE_MS;
async function mesuresAuxCommits(commits: string[]): Promise<Record<string, number>[]> {
  const code = `import { lireRef } from ${JSON.stringify(pathToFileURL(join(RACINE, 'scripts', 'qualite.mjs')).href)};
const ref = lireRef(process.cwd(), ${JSON.stringify(`${SOMMET_L994}~4`)}, { plage: true });
process.stdout.write(JSON.stringify(${JSON.stringify(commits)}.map((c) => ref.mesureA(c))));`;
  const r = await lancer(process.execPath, ['--input-type=module', '-e', code], { cwd: RACINE });
  if (r.status !== 0) throw new Error(`mesureA a échoué (code ${r.status}) : ${r.stderr}`);
  return JSON.parse(r.stdout) as Record<string, number>[];
}

describe('L1051 r2 — le vrai lot de config de main, mesuré à son sommet', () => {
  it('L994 : la base de son sommet est la mesure de son arbre ; le worktree jetable est retiré', async () => {
    const present = spawnSync('git', ['cat-file', '-e', `${SOMMET_L994}^{commit}`], { cwd: RACINE }).status === 0;
    expect(present, `${SOMMET_L994} absent : clone superficiel ? (la CI clone avec fetch-depth: 0)`).toBe(true);
    const avant = worktrees();
    const ref = lireRef(RACINE, `${SOMMET_L994}~4`, { plage: true });
    const [mesure, mesureAvant] = await mesuresAuxCommits([SOMMET_L994, `${SOMMET_L994}^`]);
    const base = JSON.parse(ref.contenuA!(SOMMET_L994, BASELINE)!);
    expect(Object.keys(mesure).length).toBeGreaterThan(500);
    expect(ecartsALaMesure(base, mesure)).toEqual([]);
    expect(worktrees()).toBe(avant);
    // l'autre côté : le commit d'avant (db67d213, base écrite avant le rebase sur main) n'est PAS sa mesure — register.tsx de L996 compte
    const ecarts = ecartsALaMesure(JSON.parse(ref.contenuA!(`${SOMMET_L994}^`, BASELINE)!), mesureAvant);
    expect(ecarts.map((e) => e.cle)).toEqual(['eslint|plugins/cadence-hud/hooks/register.tsx|max-lines-per-function|total', 'eslint|plugins/cadence-hud/hooks/register.tsx|max-lines|total']);
  }, 3 * PAR_MESURE_DU_DEPOT_MS);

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

describe('L1051 r2 — le filtre des worktrees de la suite', () => {
  afterEach(cleanupTempDirs);
  it('un worktree étranger créé pendant le test ne le fait pas rougir ; un worktree laissé sous la racine reste vu, racine prise par un lien symbolique', () => {
    const depot = gitRepo();
    commit(depot, 'init');
    const racine = tempDir();
    const etrangere = tempDir();
    // la racine vue par un lien symbolique, comme TMPDIR sous macOS : git affiche le chemin réel
    const lien = join(tempDir(), 'lien');
    symlinkSync(racine, lien);
    const avant = worktreesSous(depot, lien);
    execFileSync('git', ['worktree', 'add', '-q', '--detach', join(etrangere, 'autre-run'), 'HEAD'], { cwd: depot });
    expect(worktreesSous(depot, lien)).toBe(avant);
    mkdirSync(join(racine, 'sous'));
    execFileSync('git', ['worktree', 'add', '-q', '--detach', join(racine, 'sous', 'laisse'), 'HEAD'], { cwd: depot });
    expect(worktreesSous(depot, lien)).not.toBe(avant);
    expect(worktreesSous(depot, lien)).toContain(`worktree ${realpathSync(racine)}/sous/laisse`);
  });
});
