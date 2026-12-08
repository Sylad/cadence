// L955 (suite de L822) : quand l'API des runs est en panne, l'étape « Qualité du code (cliquet) » de tests.yml se replie (plage poussée, parent…) et le
// run restait vert sans rien en dire : la panne passait inaperçue. Tout repli écrit maintenant une annotation `::warning::` (lue par GitHub en début de
// ligne, montrée dans le résumé du run) qui dit la cause et la référence prise ; un dernier run vert trouvé n'en écrit aucune. Le bloc `run: |` est joué
// tel qu'écrit, avec un faux `gh` (test/cliquet-ci.ts).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BASELINE, serialiser } from '../scripts/qualite.mjs';
import { jouer } from './cliquet-ci.js';
import { cleanupTempDirs, gitRepo } from './helpers.js';

afterAll(cleanupTempDirs);

const MESURE = { 'eslint|src/a.ts|regle': 2, 'eslint|src/a.ts|regle|total': 2 };
const PANNE = "l'API des runs n'a pas répondu (gh api en échec)";

/** main avec `n` commits, origin/main à la pointe ; rend le dossier et les sha, du plus ancien au plus récent. */
function depot(n: number) {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  git('checkout', '-qB', 'main');
  execFileSync('mkdir', ['-p', join(dir, 'src')]);
  writeFileSync(join(dir, 'src/a.ts'), 'export const a = 1;\n');
  const shas: string[] = [];
  for (let i = 0; i < n; i++) {
    writeFileSync(join(dir, BASELINE), serialiser(MESURE));
    writeFileSync(join(dir, 'README.md'), `${i}\n`);
    git('add', '-A'); git('commit', '-qm', `c${i}`);
    shas.push(git('rev-parse', 'HEAD'));
  }
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { dir, git, shas };
}

/** Les lignes d'annotation de la sortie : GitHub ne lit `::warning` qu'en tout début de ligne. */
const avertissements = (sortie: string) => sortie.split('\n').filter((l) => l.startsWith('::warning '));

describe('L955 — un repli du cliquet de la CI se voit', () => {
  it('dernier run vert trouvé : la ligne « Dernier run vert : <sha> », aucune annotation', () => {
    const { dir, shas } = depot(3);
    const r = jouer(dir, [shas[1], shas[0]], MESURE);
    expect(r.code, r.sortie).toBe(0);
    expect(r.sortie).toContain(`Dernier run vert : ${shas[1]}\n`);
    expect(avertissements(r.sortie)).toEqual([]);
  });

  it('API en panne sur main, before ancêtre : annotation qui dit la panne et la plage poussée prise', () => {
    const { dir, shas } = depot(3);
    const r = jouer(dir, 'panne', MESURE, 'main', shas[0]);
    expect(r.code).toBe(0); // la panne ne rend pas le run rouge : elle se voit
    expect(r.sortie).not.toContain('Dernier run vert');
    const w = avertissements(r.sortie);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/^::warning title=[^:,]+::/); // titre sans « : » ni « , », qui couperaient la commande
    expect(w[0]).toContain(PANNE);
    expect(w[0]).toContain(`repli sur la plage poussée (${shas[0]}..${shas[2]})`);
  });

  it('API en panne sur main sans before utilisable : annotation qui dit le parent pris', () => {
    const { dir, shas } = depot(3);
    const r = jouer(dir, 'panne', MESURE, 'main', '0'.repeat(40));
    const w = avertissements(r.sortie);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain(PANNE);
    expect(w[0]).toContain(`repli sur le parent (${shas[1]})`);
    expect(r.sortie).toContain(`contre=${shas[1]}`);
  });

  it('API qui répond sans run vert ancêtre de HEAD : la cause n\'est pas la panne', () => {
    const { dir, shas } = depot(2);
    const r = jouer(dir, [], MESURE);
    const w = avertissements(r.sortie);
    expect(w).toHaveLength(1);
    expect(w[0]).not.toContain(PANNE);
    expect(w[0]).toContain("aucun run vert de main n'est un ancêtre de HEAD");
    expect(w[0]).toContain(`repli sur le parent (${shas[0]})`);
  });

  it('branche neuve en panne : annotation qui dit la branche par défaut', () => {
    const { dir, git } = depot(2);
    git('checkout', '-qb', 'diag/essai');
    writeFileSync(join(dir, 'README.md'), 'diag\n');
    git('add', '-A'); git('commit', '-qm', 'diag');
    const r = jouer(dir, 'panne', MESURE, 'diag/essai');
    const w = avertissements(r.sortie);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain(PANNE);
    expect(w[0]).toContain('repli sur la branche par défaut (origin/main)');
  });

  it('premier commit : annotation qui dit la base seule', () => {
    const { dir } = depot(1);
    const r = jouer(dir, [], MESURE);
    expect(r.code).toBe(0);
    const w = avertissements(r.sortie);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('repli sur la base seule, sans commit plus ancien');
  });
});
