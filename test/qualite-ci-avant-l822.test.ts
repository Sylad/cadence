// L822 (issue #72, côté CI de cadence) : tests.yml lançait `npm run qualite -- --contre origin/main` ; sur un push à main, origin/main EST le commit
// poussé, le départ de scripts/qualite.mjs était HEAD et la base était comparée à elle-même : une mesure empirée, commitée avec sa base relevée à la main,
// passait. Le commit d'avant le push (github.event.before, r0) ne suffisait pas (revue r1) : un run annulé par cancel-in-progress ou rouge laisse sa pointe
// non vérifiée, et un force push n'a plus de before. L'étape compare au dernier commit dont un run a été vert (API GitHub, ici un faux `gh`) ; à défaut,
// sur la branche par défaut, à la plage poussée (before, s'il est un ancêtre de HEAD) puis au parent — plus au dernier tag v* depuis L1051. Ce test joue le bloc `run: |` de l'étape telle qu'écrite dans tests.yml, `npm run qualite --` remplacé par un lanceur qui appelle le vrai
// cliquet (retardSurBranche, lireRef, appliquer) sur une mesure donnée : ESLint, knip et jscpd ne tournent pas dans un dépôt jetable.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BASELINE, serialiser } from '../scripts/qualite.mjs';
import { contre, etape, jouer, WF } from './cliquet-ci.js';
import { cleanupTempDirs, gitRepo } from './helpers.js';

afterAll(cleanupTempDirs);

const ZEROS = '0'.repeat(40);
const DEPART = { 'eslint|src/a.ts|regle': 2, 'eslint|src/a.ts|regle|total': 2 };
const PIRE = { 'eslint|src/a.ts|regle': 3, 'eslint|src/a.ts|regle|total': 3 };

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

  it('sur un tag (L1305, appelé par publish.yml) : les runs lus sont ceux de la branche par défaut, une branche nommée comme un tag garde les siens', () => {
    const d = depot();
    d.pousser('empire et relève', empireEtReleve);
    const r = jouer(d.dir, [d.avant], PIRE, 'v1.2.4', '', {}, 'tag');
    expect(r.code).toBe(1);
    expect(r.appels).toContain('runs?branch=main&status=success');
    expect(jouer(d.dir, [d.avant], PIRE, 'v1.2.4').appels).toContain('runs?branch=v1.2.4&status=success');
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

  it('API en panne (L1051) : la plage poussée (before), plus le dernier tag v* ; rouge quand un de ses commits relève la base', () => {
    const d = depot();
    d.git('tag', 'v1.0.0');
    d.pousser('X : ancien', { 'README.md': 'ancien\n' });
    const avant = d.git('rev-parse', 'HEAD');
    d.commit('A : empire et relève', empireEtReleve);
    d.pousser('B : propre', { 'README.md': 'x\n' });
    const r = jouer(d.dir, 'panne', PIRE, 'main', avant);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain('HTTP 503'); // la panne se lit dans le journal, elle n'arrête pas l'étape
    expect(r.sortie).toContain(`Plage poussée : ${avant}..`);
    expect(r.sortie).toContain(`contre=${avant}`);
    expect(r.sortie).not.toContain('contre=v1.0.0');
    expect(r.sortie).toContain('remonte par rapport à');
  });

  it('API en panne, force push (before hors de l\'historique) ou branche neuve (before à zéro) : le parent', () => {
    const d = depot();
    const ancien = d.pousser('X : ancien', { 'README.md': 'ancien\n' });
    d.git('reset', '-q', '--hard', d.avant);
    const parent = d.pousser('A\' : propre', { 'README.md': 'a\n' });
    d.pousser('B\' : propre', { 'README.md': 'b\n' });
    for (const avant of [ancien, ZEROS, '']) {
      const r = jouer(d.dir, 'panne', DEPART, 'main', avant);
      expect(r.code, avant).toBe(0);
      expect(r.sortie, avant).toContain(`contre=${parent}`);
    }
  });

  it('HEAD déjà vert (run relancé à la main) ou tagué : jamais comparé à lui-même', () => {
    const d = depot();
    const tete = d.pousser('empire et relève', empireEtReleve);
    expect(jouer(d.dir, [tete, d.avant], PIRE).sortie).toContain(`contre=${d.avant}`);
    d.git('tag', 'v2.0.0');
    const r = jouer(d.dir, 'panne', PIRE);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain(`contre=${d.avant}`); // ni before ni run vert : le parent, jamais le tag de HEAD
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

  it('le workflow : plus de --contre origin/main ni de tag v*, before en repli seulement (L1051), le jeton et le droit de lire les runs, historique et tags complets', () => {
    const { texte } = etape();
    expect(texte).not.toMatch(/--contre origin\/main/);
    expect(texte).toContain('POUSSE_AVANT: ${{ github.event.before }}');
    expect(texte).not.toMatch(/git describe --tags/);
    expect(etape().script.indexOf('POUSSE_AVANT')).toBeGreaterThan(etape().script.indexOf('Dernier run vert')); // le dernier run vert d'abord
    expect(texte).toContain('GH_TOKEN: ${{ github.token }}');
    expect(texte).toContain('github.event.repository.default_branch');
    expect(WF).toMatch(/^permissions:\n(?: {2}.*\n)*? {2}actions: read/m);
    expect(WF).toMatch(/cancel-in-progress: true/); // la raison de ce départ : tant qu'elle reste, before ne suffit pas
    expect(WF).toMatch(/- uses: actions\/checkout@v\d+\n\s+with:\n(?:\s+.*\n)*?\s+fetch-depth: 0/);
  });
});
