// L822 (issue #72, côté CI de cadence) : tests.yml lançait `npm run qualite -- --contre origin/main` ; sur un push à main, origin/main EST le commit
// poussé, le départ de scripts/qualite.mjs était HEAD et la base était comparée à elle-même : une mesure empirée, commitée avec sa base relevée à la main,
// passait. Le commit d'avant le push (github.event.before, r0) ne suffisait pas (revue r1) : un run annulé par cancel-in-progress ou rouge laisse sa pointe
// non vérifiée, et un force push n'a plus de before. L'étape compare au dernier commit dont un run a été vert (API GitHub, ici un faux `gh`), sinon au
// dernier tag v*. Ce test joue le bloc `run: |` de l'étape telle qu'écrite dans tests.yml, `npm run qualite --` remplacé par un lanceur qui appelle le vrai
// cliquet (retardSurBranche, lireRef, appliquer) sur une mesure donnée : ESLint, knip et jscpd ne tournent pas dans un dépôt jetable.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

/** Un faux `gh` : note ses arguments, rend les sha de FAUX_GH_VERTS (un par ligne, comme `--jq '.workflow_runs[].head_sha'`), ou échoue si FAUX_GH_PANNE. */
const binGh = (() => {
  const bin = join(tempDir(), 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "$@" >> "$FAUX_GH_LOG"\n[ -n "$FAUX_GH_PANNE" ] && { echo "HTTP 503" >&2; exit 1; }\nprintf \'%s\\n\' $FAUX_GH_VERTS\n');
  chmodSync(join(bin, 'gh'), 0o755);
  return bin;
})();

/** Joue l'étape dans `dir` comme la CI (bash -e) : `verts` les sha des runs verts rendus par l'API (récents d'abord), 'panne' si l'API échoue ; la mesure du sommet est `mesure`. */
function jouer(dir: string, verts: string[] | 'panne', mesure: Record<string, number>, branche = 'main') {
  const { script } = etape();
  expect(script).toContain('npm run qualite -- ');
  const log = join(tempDir(), 'gh.log');
  const p = spawnSync('bash', ['-e', '-c', script.replace('npm run qualite --', `node ${JSON.stringify(lanceur)}`)], {
    cwd: dir, encoding: 'utf8',
    env: {
      ...process.env, PATH: `${binGh}:${process.env.PATH}`, DEFAUT: 'main', GH_TOKEN: 'x', GITHUB_REPOSITORY: 'Sylad/cadence', GITHUB_REF_NAME: branche,
      FAUX_GH_LOG: log, FAUX_GH_VERTS: verts === 'panne' ? '' : verts.join(' '), FAUX_GH_PANNE: verts === 'panne' ? '1' : '', QUALITE_TEST_MESURE: JSON.stringify(mesure),
    },
  });
  let appels = '';
  try { appels = readFileSync(log, 'utf8'); } catch { /* gh jamais appelé */ }
  return { code: p.status, sortie: `${p.stdout}${p.stderr}`, appels };
}

/** Le vrai cliquet contre une référence donnée, hors workflow : ce qu'aurait rendu l'étape d'avant (r0 : github.event.before, ou HEAD~1). */
const contre = (dir: string, ref: string, mesure: Record<string, number>) =>
  spawnSync('node', [lanceur, '--contre', ref], { cwd: dir, encoding: 'utf8', env: { ...process.env, QUALITE_TEST_MESURE: JSON.stringify(mesure) } }).status;

/** main : src/a.ts et sa base DEPART ; origin/main suit main. `pousser` commit puis avance origin/main, comme après un push. */
function depot() {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (msg: string, fichiers: Record<string, string>) => {
    for (const [f, c] of Object.entries(fichiers)) writeFileSync(join(dir, f), c);
    git('add', '-A'); git('commit', '-qm', msg);
    return git('rev-parse', 'HEAD');
  };
  git('checkout', '-qB', 'main');
  execFileSync('mkdir', ['-p', join(dir, 'src')]);
  commit('depart', { [BASELINE]: serialiser(DEPART), 'src/a.ts': 'export const a = 1;\n' });
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const pousser = (msg: string, fichiers: Record<string, string>) => { const sha = commit(msg, fichiers); git('update-ref', 'refs/remotes/origin/main', 'HEAD'); return sha; };
  return { dir, git, commit, pousser, avant: git('rev-parse', 'HEAD') };
}

/** Le cas de l'issue : une mesure empirée et la base relevée à la main pour la couvrir, dans le même commit. */
const empireEtReleve = { [BASELINE]: serialiser(PIRE), 'src/a.ts': 'export const a = 2;\n' };

describe('L822 — le cliquet de la CI compare au dernier état vérifié', () => {
  it('le défaut : contre origin/main (= le commit poussé), le push qui empire une mesure en relevant la base passe', () => {
    const d = depot();
    d.pousser('empire et relève', empireEtReleve);
    expect(contre(d.dir, 'origin/main', PIRE)).toBe(0); // la base comparée à elle-même : c'est le trou
  });

  it('push à main qui empire une mesure en relevant la base : rouge contre le dernier run vert, l\'API interrogée pour ce workflow, cette branche, les runs réussis', () => {
    const d = depot();
    d.pousser('empire et relève', empireEtReleve);
    const r = jouer(d.dir, [d.avant], PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain(`Dernier run vert : ${d.avant}`);
    expect(r.sortie).toContain(`contre=${d.avant}`);
    expect(r.sortie).toContain('remonte par rapport à');
    expect(r.sortie).toContain('eslint|src/a.ts|regle');
    expect(r.appels).toContain('api repos/Sylad/cadence/actions/workflows/tests.yml/runs?branch=main&status=success&per_page=100');
    expect(r.appels).toContain(".workflow_runs[].head_sha");
  });

  it('rafale annulée (revue r1, M1) : le push A relève la base, son run est annulé, le push B est propre → rouge contre le dernier run vert, d\'avant A', () => {
    const d = depot();
    const a = d.pousser('A : empire et relève', empireEtReleve); // run annulé par cancel-in-progress : jamais vert
    d.pousser('B : propre', { 'README.md': 'x\n' });
    expect(contre(d.dir, a, PIRE)).toBe(0); // r0 : contre github.event.before (= la pointe de A), B passait
    const r = jouer(d.dir, [d.avant], PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain(`contre=${d.avant}`);
    expect(r.sortie).toContain('remonte par rapport à');
  });

  it('un run rouge suivi d\'un push propre reste rouge : le run rouge n\'est pas un état vérifié', () => {
    const d = depot();
    d.pousser('A : empire et relève', empireEtReleve); // run rouge : absent des runs réussis
    d.pousser('B : propre', { 'README.md': 'x\n' });
    expect(jouer(d.dir, [d.avant], PIRE).code).toBe(1);
  });

  it('force push à main (revue r1, m2) : les runs verts de l\'historique réécrit sont sautés, le dernier vert ancêtre de HEAD est pris', () => {
    const d = depot();
    const ancien = d.pousser('X : ancien, vert', { 'README.md': 'ancien\n' });
    d.git('reset', '-q', '--hard', d.avant);
    d.commit('A\' : empire et relève', empireEtReleve);
    d.pousser('B\' : propre', { 'README.md': 'x\n' }); // force push : before (X) n'est plus un ancêtre
    expect(contre(d.dir, 'HEAD~1', PIRE)).toBe(0); // r0 : le repli HEAD~1 ne voyait que B'
    const r = jouer(d.dir, [ancien, d.avant], PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain(`contre=${d.avant}`);
  });

  it('force push à main, API en panne : le dernier tag v* d\'avant HEAD, rouge', () => {
    const d = depot();
    d.git('tag', 'v1.0.0');
    d.commit('A\' : empire et relève', empireEtReleve);
    d.pousser('B\' : propre', { 'README.md': 'x\n' });
    const r = jouer(d.dir, 'panne', PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain('HTTP 503'); // la panne se lit dans le journal, elle n'arrête pas l'étape
    expect(r.sortie).toContain('contre=v1.0.0');
    expect(r.sortie).toContain('remonte par rapport à v1.0.0');
  });

  it('HEAD déjà vert (run relancé à la main) ou tagué : jamais comparé à lui-même', () => {
    const d = depot();
    const tete = d.pousser('empire et relève', empireEtReleve);
    expect(jouer(d.dir, [tete, d.avant], PIRE).sortie).toContain(`contre=${d.avant}`);
    d.git('tag', 'v2.0.0');
    const r = jouer(d.dir, 'panne', PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain(`contre=${d.avant}`); // ni tag d'avant HEAD ni run vert : le parent
  });

  it('pas de faux refus : un push propre passe, et une mesure empirée sans base relevée reste rouge', () => {
    const d = depot();
    d.pousser('propre', { 'README.md': 'x\n' });
    expect(jouer(d.dir, [d.avant], DEPART).code).toBe(0);
    const pire = jouer(d.dir, [d.avant], PIRE);
    expect(pire.code).toBe(1);
    expect(pire.sortie).toContain('empirent');
  });

  it('branche neuve (diag/…) sans run vert → la branche par défaut, rouge', () => {
    const d = depot();
    d.git('checkout', '-qb', 'diag/essai');
    d.commit('empire et relève', empireEtReleve);
    const r = jouer(d.dir, [], PIRE, 'diag/essai');
    expect(r.code).toBe(1);
    expect(r.sortie).toContain('contre=origin/main');
    expect(r.sortie).toContain('remonte par rapport à origin/main');
    expect(r.appels).toContain('branch=diag/essai&');
  });

  it('premier commit (aucun parent, aucun run vert) : mesuré contre la base seule, sans erreur de git', () => {
    const dir = gitRepo();
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
    git('checkout', '-qB', 'main');
    writeFileSync(join(dir, BASELINE), serialiser(DEPART));
    git('add', '-A'); git('commit', '-qm', 'premier');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const r = jouer(dir, [], DEPART);
    expect(r.code).toBe(0);
    expect(r.sortie).toContain('contre=aucun');
  });

  it('le workflow : plus de --contre origin/main ni de before, le jeton et le droit de lire les runs, historique et tags complets', () => {
    const { texte } = etape();
    expect(texte).not.toMatch(/--contre origin\/main/);
    expect(texte).not.toContain('github.event.before');
    expect(texte).toContain('GH_TOKEN: ${{ github.token }}');
    expect(texte).toContain('github.event.repository.default_branch');
    expect(WF).toMatch(/^permissions:\n(?: {2}.*\n)*? {2}actions: read/m);
    expect(WF).toMatch(/cancel-in-progress: true/); // la raison de ce départ : tant qu'elle reste, before ne suffit pas
    expect(WF).toMatch(/- uses: actions\/checkout@v\d+\n\s+with:\n(?:\s+.*\n)*?\s+fetch-depth: 0/);
  });
});
