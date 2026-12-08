// L928 (absorbe L929) : le refus d'un lot « config: true » dit OÙ le plan est lu. Vécu 27-11 côté pro : un lot passé de config: true à ordinaire
// dans la plage restait jugé config: true par `cadence analyse --contre <base>` (plan lu à <base>), et le refus ne le disait pas : poussée en trois temps.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../scripts/analyse.mjs';
import { appliquer, BASELINE, lireRef, serialiser } from '../scripts/qualite.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
const ecrire = (r: string, f: string, c: string) => { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), c); };
const commit = (r: string, message: string, fichiers: Record<string, string>) => {
  for (const [f, c] of Object.entries(fichiers)) ecrire(r, f, c);
  git(r, 'add', '--', ...Object.keys(fichiers));
  git(r, 'commit', '-qm', message);
  return git(r, 'rev-parse', 'HEAD');
};

const PLAN = (l5: boolean, l6: boolean) =>
  `project: p\nlots:\n  - id: L5\n    title: seuils\n${l5 ? '    config: true\n' : ''}  - id: L6\n    title: code\n${l6 ? '    config: true\n' : ''}`;
// le faux outil de test/analyse-l801.test.ts : une violation `no-todo` par ligne « TODO » des .js de src/
const OUTIL = `import { readdirSync, readFileSync } from 'node:fs';
console.log(JSON.stringify(readdirSync('src').filter((f) => f.endsWith('.js')).map((f) => ({ filePath: process.cwd() + '/src/' + f,
  messages: readFileSync('src/' + f, 'utf8').split('\\n').filter((l) => l.includes('TODO')).map(() => ({ ruleId: 'no-todo', message: 'todo' })) }))));
`;

async function cadence(cwd: string, ...argv: string[]) {
  const l: string[] = [];
  const code = await main(argv, { cwd, out: (x) => l.push(x), err: (x) => l.push(x) });
  return { code, sortie: l.join('\n') };
}

/** main : l'outil `lint` (configs: [seuils.json]) et sa base ; `plan` : le plan natif du départ (absent : aucun) ; puis la branche d'un run. */
async function depot(plan: string | null) {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main');
  ecrire(r, 'outil.mjs', OUTIL);
  ecrire(r, 'seuils.json', '{"max":1}\n');
  ecrire(r, 'cadence.yaml', 'analyse:\n  - name: lint\n    command: node outil.mjs\n    format: eslint-json\n    configs: [seuils.json]\n');
  ecrire(r, 'src/a.js', 'x // TODO\n');
  ecrire(r, 'lib/aide.mjs', 'export const aide = 1;\n');
  if (plan !== null) ecrire(r, '.cadence/raf.yaml', plan);
  expect((await cadence(r, '--init')).code).toBe(0);
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
  const depart = git(r, 'rev-parse', '--short=7', 'HEAD');
  git(r, 'checkout', '-qb', 'cadence/run-1');
  return { r, depart };
}

describe('L928 — cadence analyse --contre : le refus dit que le plan est lu au départ', () => {
  it('le cas vécu : L5, config: true au départ, passé ordinaire dans la plage, reste jugé config: true — le refus le dit', async () => {
    const { r, depart } = await depot(PLAN(true, false));
    commit(r, 'plan: L5 n\'est plus un lot de config', { '.cadence/raf.yaml': PLAN(false, false) });
    commit(r, 'feat(L5): seuils et code', { 'seuils.json': '{"max":2}\n', 'lib/aide.mjs': 'export const aide = 2;\n' });
    const { code, sortie } = await cadence(r, '--contre', 'main');
    expect(code).toBe(1);
    expect(sortie).toContain(`lib/aide.mjs : un lot déclaré « config: true » au plan ne touche que les fichiers de config et leurs tests (le reste est du code : un autre lot) — plan lu à main (${depart}), pas dans l'arbre : un lot qui a gagné ou perdu « config: true » depuis y est jugé comme là, jusqu'à ce que ce changement du plan y soit (le pousser seul, avant le lot)`);
  });

  it('dans l\'autre sens : L6, ordinaire au départ, déclaré config: true dans la plage, change une config — refusé, le refus dit où le plan est lu', async () => {
    const { r, depart } = await depot(PLAN(false, false));
    commit(r, 'plan: L6 devient un lot de config', { '.cadence/raf.yaml': PLAN(false, true) });
    commit(r, 'feat(L6): seuils', { 'seuils.json': '{"max":2}\n' });
    const { code, sortie } = await cadence(r, '--contre', 'main');
    expect(code).toBe(1);
    expect(sortie).toContain(`seuils.json (modifié) diffère(nt) de main (${depart})`);
    expect(sortie).toContain(`— plan lu à main (${depart}), pas dans l'arbre`);
  });

  it('sans plan natif au départ, aucun lot ne peut être config: true : le refus ne parle pas du plan', async () => {
    const { r } = await depot(null);
    commit(r, 'feat(L6): seuils', { 'seuils.json': '{"max":2}\n' });
    const { code, sortie } = await cadence(r, '--contre', 'main');
    expect(code).toBe(1);
    expect(sortie).toContain('seuils.json (modifié) diffère(nt) de main');
    expect(sortie).not.toContain('plan lu à');
  });

  it('un lot config: true au départ qui ne touche que sa config passe, sans ligne sur le plan', async () => {
    const { r } = await depot(PLAN(true, false));
    commit(r, 'feat(L5): seuils', { 'seuils.json': '{"max":2}\n' });
    const { code, sortie } = await cadence(r, '--contre', 'main');
    expect(sortie).not.toContain('plan lu à');
    expect(code).toBe(0);
  });
});

describe('L928 — cliquet qualité --plage (CI) : le plan lu est celui que voit le commit', () => {
  const DEPART = { 'eslint|src/a.ts|regle': 1 };
  const regle = 'export default [{ rules: { regle: "error" } }];\n';
  function depot() {
    const r = tempDir();
    git(r, 'init', '-q', '-b', 'main');
    ecrire(r, BASELINE, serialiser(DEPART));
    ecrire(r, 'src/a.ts', 'export const a = 1;\n');
    ecrire(r, 'eslint.config.mjs', 'export default [];\n');
    ecrire(r, '.cadence/raf.yaml', PLAN(false, false).replace(/L5/g, 'L1').replace(/L6/g, 'L2'));
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'depart');
    return { r, depart: git(r, 'rev-parse', '--short=7', 'HEAD') };
  }

  it('un lot déclaré config: true par un commit de plan de la plage : le refus nomme ce commit, pas le départ', () => {
    const { r, depart } = depot();
    const planSha = commit(r, 'plan: L2 devient un lot de config', { '.cadence/raf.yaml': PLAN(false, true).replace(/L5/g, 'L1').replace(/L6/g, 'L2') });
    commit(r, 'feat(L2): règle et code', { 'eslint.config.mjs': regle, 'src/a.ts': 'export const a = 2;\n' });
    const verdict = appliquer(r, 'verifier', DEPART, lireRef(r, depart, { plage: true }));
    expect(verdict.code).toBe(1);
    expect(verdict.texte).toContain(`src/a.ts : un lot déclaré « config: true » au plan ne touche que les fichiers de config`);
    expect(verdict.texte).toContain(`— plan lu à ${planSha.slice(0, 7)} (commit de plan de la plage), pas dans l'arbre`);
    expect(verdict.texte).not.toContain(`plan lu à ${depart}`);
  });
});
