// L822 (issue #72, côté CI de cadence) : tests.yml lançait `npm run qualite -- --contre origin/main` ; sur un push à main, origin/main EST le commit
// poussé, le départ de scripts/qualite.mjs était HEAD et la base était comparée à elle-même : une mesure empirée, commitée avec sa base relevée à la main,
// passait. L'étape suit désormais la recette de L811 (docs/analyse.md) : le commit d'avant le push, et ses replis. Ce test joue le bloc `run: |` de
// l'étape telle qu'écrite dans tests.yml, `npm run qualite --` remplacé par un lanceur qui appelle le vrai cliquet (retardSurBranche, lireRef, appliquer)
// sur une mesure donnée : ESLint, knip et jscpd ne tournent pas dans un dépôt jetable.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BASELINE, serialiser } from '../scripts/qualite.mjs';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const RACINE = join(import.meta.dirname, '..');
const WF = readFileSync(join(RACINE, '.github/workflows/tests.yml'), 'utf8');
const ZEROS = '0'.repeat(40);
const DEPART = { 'eslint|src/a.ts|regle': 2, 'eslint|src/a.ts|regle|total': 2 };
const PIRE = { 'eslint|src/a.ts|regle': 3, 'eslint|src/a.ts|regle|total': 3 };

/** L'étape « Qualité du code (cliquet) » de tests.yml : son bloc d'env et son bloc `run: |`. */
function etape(): { texte: string; script: string } {
  const debut = WF.indexOf('- name: Qualité du code (cliquet)');
  expect(debut, 'étape du cliquet dans tests.yml').toBeGreaterThan(0);
  const texte = WF.slice(debut, WF.indexOf('\n      - ', debut + 1));
  const bloc = /^ {8}run: \|\n((?: {10}.*\n?)+)/m.exec(texte);
  expect(bloc, 'bloc run: | du cliquet').not.toBeNull();
  return { texte, script: bloc![1].split('\n').map((l) => l.slice(10)).join('\n') };
}

/** Le lanceur : la ligne de commande de scripts/qualite.mjs, la mesure lue dans QUALITE_TEST_MESURE au lieu des outils. */
const LANCEUR = `import { appliquer, lireRef, retardSurBranche } from ${JSON.stringify(join(RACINE, 'scripts/qualite.mjs'))};
const args = process.argv.slice(2);
const i = args.indexOf('--contre');
const ref = i >= 0 ? args[i + 1] : null;
console.log('contre=' + (ref ?? 'aucun'));
const retard = ref ? retardSurBranche(process.cwd(), ref) : null;
if (retard) { console.error(retard.texte); process.exit(retard.code); }
const { code, texte } = appliquer(process.cwd(), 'verifier', JSON.parse(process.env.QUALITE_TEST_MESURE), ref ? lireRef(process.cwd(), ref) : null);
(code ? console.error : console.log)(texte);
process.exit(code);
`;
const lanceur = (() => { const f = join(tempDir(), 'lanceur.mjs'); writeFileSync(f, LANCEUR); return f; })();

/** Joue l'étape dans `dir` comme la CI (bash -e), la mesure du sommet étant `mesure`. */
function jouer(dir: string, AVANT: string, mesure: Record<string, number>) {
  const { script } = etape();
  expect(script).toContain('npm run qualite -- ');
  const p = spawnSync('bash', ['-e', '-c', script.replace('npm run qualite --', `node ${JSON.stringify(lanceur)}`)], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, AVANT, DEFAUT: 'main', QUALITE_TEST_MESURE: JSON.stringify(mesure) },
  });
  return { code: p.status, sortie: `${p.stdout}${p.stderr}` };
}

/** main : src/a.ts et sa base DEPART ; origin/main suit main. `pousser` commit puis avance origin/main, comme après un push. */
function depot() {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (msg: string, fichiers: Record<string, string>) => {
    for (const [f, c] of Object.entries(fichiers)) writeFileSync(join(dir, f), c);
    git('add', '-A'); git('commit', '-qm', msg);
  };
  git('checkout', '-qB', 'main');
  execFileSync('mkdir', ['-p', join(dir, 'src')]);
  commit('depart', { [BASELINE]: serialiser(DEPART), 'src/a.ts': 'export const a = 1;\n' });
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const pousser = (msg: string, fichiers: Record<string, string>) => { commit(msg, fichiers); git('update-ref', 'refs/remotes/origin/main', 'HEAD'); };
  return { dir, git, commit, pousser, avant: git('rev-parse', 'HEAD') };
}

/** Le cas de l'issue : une mesure empirée et la base relevée à la main pour la couvrir, dans le même commit. */
const empireEtReleve = { [BASELINE]: serialiser(PIRE), 'src/a.ts': 'export const a = 2;\n' };

describe('L822 — le cliquet de la CI compare au commit d\'avant le push', () => {
  it('le défaut : contre origin/main (= le commit poussé), le push qui empire une mesure en relevant la base passe', () => {
    const d = depot();
    d.pousser('empire et relève', empireEtReleve);
    const ancien = spawnSync('node', [lanceur, '--contre', 'origin/main'], {
      cwd: d.dir, encoding: 'utf8', env: { ...process.env, QUALITE_TEST_MESURE: JSON.stringify(PIRE) },
    });
    expect(ancien.status).toBe(0); // la base comparée à elle-même : c'est le trou
  });

  it('push à main qui empire une mesure en relevant la base : l\'étape est rouge contre github.event.before', () => {
    const d = depot();
    d.pousser('empire et relève', empireEtReleve);
    const r = jouer(d.dir, d.avant, PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain(`contre=${d.avant}`);
    expect(r.sortie).toContain('remonte par rapport à');
    expect(r.sortie).toContain('eslint|src/a.ts|regle');
  });

  it('push de 2 commits (base relevée, puis un commit propre) : rouge contre before', () => {
    const d = depot();
    d.commit('empire et relève', empireEtReleve);
    d.pousser('propre', { 'README.md': 'x\n' });
    const r = jouer(d.dir, d.avant, PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain('remonte par rapport à');
  });

  it('pas de faux refus : un push propre passe, et une mesure empirée sans base relevée reste rouge', () => {
    const d = depot();
    d.pousser('propre', { 'README.md': 'x\n' });
    expect(jouer(d.dir, d.avant, DEPART).code).toBe(0);
    const pire = jouer(d.dir, d.avant, PIRE);
    expect(pire.code).toBe(1);
    expect(pire.sortie).toContain('empirent');
  });

  it('replis sur main : before à zéros, vide (workflow_dispatch) ou absent du clone (force push) → le parent, rouge', () => {
    const d = depot();
    d.pousser('empire et relève', empireEtReleve);
    for (const AVANT of [ZEROS, '', 'deadbeef'.repeat(5)]) {
      const r = jouer(d.dir, AVANT, PIRE);
      expect(r.code, `AVANT=${AVANT}`).toBe(1);
      expect(r.sortie).toContain(`contre=${d.avant}`); // HEAD~1, résolu par git rev-parse
      expect(r.sortie).toContain('remonte par rapport à');
    }
  });

  it('repli sur une branche neuve (diag/…, before à zéros) → la branche par défaut, rouge', () => {
    const d = depot();
    d.git('checkout', '-qb', 'diag/essai');
    d.commit('empire et relève', empireEtReleve);
    const r = jouer(d.dir, ZEROS, PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain('contre=origin/main');
    expect(r.sortie).toContain('remonte par rapport à origin/main');
  });

  it('premier commit (aucun parent) : mesuré contre la base seule, sans erreur de git', () => {
    const dir = gitRepo();
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
    git('checkout', '-qB', 'main');
    writeFileSync(join(dir, BASELINE), serialiser(DEPART));
    git('add', '-A'); git('commit', '-qm', 'premier');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const r = jouer(dir, ZEROS, DEPART);
    expect(r.code).toBe(0);
    expect(r.sortie).toContain('contre=aucun');
  });

  it('le workflow : plus de --contre origin/main, before ou la base de la PR, historique complet', () => {
    const { texte } = etape();
    expect(texte).not.toMatch(/--contre origin\/main/);
    expect(texte).toContain("github.event_name == 'pull_request' && github.event.pull_request.base.sha || github.event.before");
    expect(texte).toContain('github.event.repository.default_branch');
    expect(WF).toMatch(/- uses: actions\/checkout@v\d+\n\s+with:\n(?:\s+.*\n)*?\s+fetch-depth: 0/);
  });
});
