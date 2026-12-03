// L1051 : la CI de cadence était rouge à chaque push depuis le 02-12 : l'étape « Qualité du code (cliquet) » jugeait une plage de dizaines de commits
// (jusqu'au tag de la dernière version) et ne reconnaissait les lots `config: true` qu'au plan de son départ. Les commits du lead (`plan: L1045 …,
// config: true`) déclaraient le lot DANS la plage : knip.json, .jscpd.json, vitest.config.ts modifiés et vitest.workspace.ts supprimé étaient refusés,
// alors que la porte du lot, partie de main où le plan le déclarait déjà, passait. La plage est maintenant jugée avec la règle de la porte : chaque commit
// voit le plan qu'avait la porte de son lot (declarationsEnChemin), ce qu'un lot de config a monté dans la base est repris (haussesDeConfig), et un fichier
// de code qu'un lot de config a touché puis rendu tel quel ne compte pas quand un autre lot l'a changé dans la plage. Ces cas jouent l'étape de tests.yml.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BASELINE, serialiser } from '../scripts/qualite.mjs';
import { contre, etape, jouer } from './cliquet-ci.js';
import { cleanupTempDirs, gitRepo } from './helpers.js';

afterAll(cleanupTempDirs);

const DEPART = { 'eslint|src/a.ts|regle': 2, 'eslint|src/a.ts|regle|total': 2 };
// une règle neuve (montée d'outil) fait compter le code existant : la base du lot de config monte à cette mesure exacte
const REGLE_NEUVE = { ...DEPART, 'eslint|src/a.ts|neuve': 1, 'eslint|src/a.ts|neuve|total': 1 };
const PIRE = { 'eslint|src/a.ts|regle': 3, 'eslint|src/a.ts|regle|total': 3 };

const lot = (id: string, config = false) => `  - id: ${id}\n    title: "lot ${id}"\n    status: doing\n${config ? '    config: true\n' : ''}`;
const plan = (...lots: string[]) => `lots:\n${lots.join('')}`;

/** main au départ (le dernier run vert) : plan avec un lot de code L2, knip.json, vitest.workspace.ts, src/a.ts, base DEPART. */
function depot() {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (msg: string, fichiers: Record<string, string | null>) => {
    for (const [f, c] of Object.entries(fichiers)) {
      if (c === null) { rmSync(join(dir, f)); continue; }
      mkdirSync(join(dir, f, '..'), { recursive: true });
      writeFileSync(join(dir, f), c);
    }
    git('add', '-A'); git('commit', '-qm', msg);
    git('update-ref', 'refs/remotes/origin/main', 'HEAD'); // le push : origin/main suit main
    return git('rev-parse', 'HEAD');
  };
  git('checkout', '-qB', 'main');
  const vert = commit('depart', {
    '.cadence/raf.yaml': plan(lot('L2')), [BASELINE]: serialiser(DEPART), 'knip.json': '{"entry":["src/a.ts"]}\n', 'vitest.workspace.ts': 'export default [];\n',
    'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n',
  });
  return { dir, git, commit, vert };
}

describe('L1051 — la CI juge la plage poussée avec la règle « config: true » de la porte', () => {
  it('le workflow passe --plage avec le départ', () => {
    expect(etape().script).toContain('npm run qualite -- ${AVANT:+--contre "$AVANT" --plage}');
  });

  it('push qui porte un lot config: true déclaré dans la plage par le lead, entre des commits de code : vert (dernier run vert comme plage poussée)', () => {
    const d = depot();
    d.commit('feat(L2): du code avant', { 'src/b.ts': 'export const b = 2;\n' });
    d.commit('plan: L5 ajouté, config: true', { '.cadence/raf.yaml': plan(lot('L2'), lot('L5', true)) });
    // le cas de L1045 : configs modifiées, vitest.workspace.ts supprimé, un fichier de code touché puis rendu tel quel, la base à la mesure du sommet
    d.commit('chore(L5): knip.json et vitest.workspace.ts, src/b.ts touché', { 'knip.json': '{"entry":["src/a.ts","src/b.ts"]}\n', 'vitest.workspace.ts': null, 'src/b.ts': 'export const b = 99;\n' });
    d.commit('chore(L5): src/b.ts rendu, base à la mesure de la règle neuve', { 'src/b.ts': 'export const b = 2;\n', [BASELINE]: serialiser(REGLE_NEUVE) });
    d.commit('plan: L5 terminé', { '.cadence/raf.yaml': plan(lot('L2'), lot('L5', true)).replace('status: doing\n    config', 'status: done\n    config') });
    const avant = d.commit('fix(L2): du code après', { 'src/b.ts': 'export const b = 3;\n' });
    d.commit('plan: L2 revu', { '.cadence/raf.yaml': plan(lot('L2'), lot('L5', true)) });

    const r = jouer(d.dir, [d.vert], REGLE_NEUVE);
    expect(r.sortie).toContain(`contre=${d.vert} --plage`);
    expect(r.code, r.sortie).toBe(0);
    // la porte (sans --plage) garde sa règle : le plan lu au départ seulement, ce départ ne déclare pas L5
    expect(contre(d.dir, d.vert, REGLE_NEUVE)).toBe(1);
    // API en panne : la plage du dernier push seulement, verte aussi
    const p = jouer(d.dir, 'panne', REGLE_NEUVE, 'main', avant);
    expect(p.sortie).toContain(`contre=${avant}`);
    expect(p.code, p.sortie).toBe(0);
  });

  it('seuil changé par un lot qui n\'est pas config: true : rouge, le fichier nommé', () => {
    const d = depot();
    d.commit('plan: L5 ajouté, config: true', { '.cadence/raf.yaml': plan(lot('L2'), lot('L5', true)) });
    d.commit('feat(L2): seuil relevé', { 'knip.json': '{"entry":["src/a.ts"],"ignore":["src/a.ts"]}\n' });
    const r = jouer(d.dir, [d.vert], DEPART);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain('knip.json (modifié) diffère(nt) de');
  });

  it('un lot ne se déclare pas lui-même config: true, dans le commit qui change le seuil ou dans un commit d\'avant', () => {
    for (const enDeux of [false, true]) {
      const d = depot();
      const declare = { '.cadence/raf.yaml': plan(lot('L2'), lot('L3', true)) };
      const seuil = { 'knip.json': '{"entry":[]}\n' };
      if (enDeux) { d.commit('chore(L3): plan', declare); d.commit('chore(L3): seuil', seuil); } else d.commit('chore(L3): plan et seuil', { ...declare, ...seuil });
      const r = jouer(d.dir, [d.vert], DEPART);
      expect(r.code, `en deux commits : ${enDeux}`).toBe(1);
      expect(r.sortie).toContain('knip.json (modifié)');
    }
  });

  it('dans une plage mêlée, un lot de config qui laisse du code, ou un lot de code qui relève la base, reste rouge', () => {
    const code = depot();
    code.commit('plan: L5 ajouté, config: true', { '.cadence/raf.yaml': plan(lot('L2'), lot('L5', true)) });
    code.commit('feat(L2): du code', { 'src/b.ts': 'export const b = 2;\n' });
    code.commit('chore(L5): knip.json et du code', { 'knip.json': '{"entry":[]}\n', 'src/a.ts': 'export const a = 5;\n' });
    const r = jouer(code.dir, [code.vert], DEPART);
    expect(r.code).toBe(1);
    expect(r.sortie).toContain('src/a.ts : un lot déclaré « config: true » au plan ne touche que');

    const base = depot();
    base.commit('plan: L5 ajouté, config: true', { '.cadence/raf.yaml': plan(lot('L2'), lot('L5', true)) });
    base.commit('chore(L5): base à la mesure de la règle neuve', { 'knip.json': '{"entry":[]}\n', [BASELINE]: serialiser(REGLE_NEUVE) });
    base.commit('feat(L2): empire et relève', { 'src/a.ts': 'export const a = 2;\n', [BASELINE]: serialiser({ ...REGLE_NEUVE, ...PIRE }) });
    const b = jouer(base.dir, [base.vert], { ...REGLE_NEUVE, ...PIRE });
    expect(b.code).toBe(1);
    expect(b.sortie).toContain('remonte par rapport à');
    expect(b.sortie).toContain('eslint|src/a.ts|regle : 2 → 3');
    expect(b.sortie).not.toContain('eslint|src/a.ts|neuve :');
  });
});
