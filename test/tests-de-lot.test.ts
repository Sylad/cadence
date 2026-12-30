// scripts/tests-de-lot.mjs (L1294, D-131) : un NOUVEAU fichier de test au nom d'un lot du plan est signalé, par `cadence analyse --contre` et par la
// porte de ce dépôt (test/qualite-l462.test.ts, R9). Noms réels : ceux de test/ et v2/test/ de ce dépôt au 30-12, contre les ids de .cadence/raf.yaml.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LIGNE_TEST_DE_LOT, testsDeLot } from '../scripts/tests-de-lot.mjs';
import { idsDuPlan } from '../scripts/lot-de-config.mjs';
import { lignesARelire, main } from '../scripts/analyse.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const REPO = join(import.meta.dirname, '..');
const noms = (fichiers: string[], ids: string[]) => testsDeLot(fichiers, ids).map((t) => `${t.fichier} ${t.lot}`);

describe('le nom d\'un fichier de test porte l\'id d\'un lot', () => {
  it('les noms de ce dépôt, contre les ids de son plan : ceux d\'un lot, pas ceux d\'un module', () => {
    const ids = idsDuPlan(REPO);
    expect(noms(['test/analyse-l801.test.ts', 'test/fiche-converge-docs-L572.test.ts', 'test/qualite-l477-bords-r6-r16.test.ts', 'v2/test/run-gel-formatage-l1070.test.ts'], ids))
      .toEqual(['test/analyse-l801.test.ts L801', 'test/fiche-converge-docs-L572.test.ts L572', 'test/qualite-l477-bords-r6-r16.test.ts L477', 'v2/test/run-gel-formatage-l1070.test.ts L1070']);
    expect(noms(['test/dates.test.ts', 'test/tests-de-lot.test.ts', 'v2/test/budget.test.ts'], ids)).toEqual([]);
  });

  it('un id entier, quelle que soit la casse et la techno ; ni un préfixe, ni la fin d\'un mot', () => {
    expect(noms(['t/test_l12.py', 't/PorteL12Test.java', 't/porte_l12_test.go', 't/L12.spec.tsx'], ['L12'])).toHaveLength(4);
    expect(noms(['t/porte-l123.test.ts', 't/html12.test.ts', 't/porte-l12n.test.ts', 't/porte-l1.test.ts'], ['L12'])).toEqual([]);
  });

  it('seul un fichier de test compte : ni une aide, ni un script, ni un dossier au nom du lot', () => {
    expect(noms(['test/l12-depot.ts', 'scripts/l12.mjs', 'docs/L12.md', 'test/l12/porte.test.ts'], ['L12'])).toEqual([]);
  });
});

describe('cadence analyse --contre signale le fichier neuf, sans refuser', () => {
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
  const ecrire = (r: string, f: string, t = '// test\n') => { mkdirSync(dirname(join(r, f)), { recursive: true }); writeFileSync(join(r, f), t); };
  const analyse = async (r: string, ...argv: string[]) => {
    const l: string[] = [];
    const code = await main(argv, { cwd: r, out: (x: string) => l.push(x), err: (x: string) => l.push(x) });
    return { code, lignes: l.join('\n').split('\n').filter((x) => x.startsWith(LIGNE_TEST_DE_LOT)) };
  };
  async function depot(plan = true): Promise<string> {
    const r = tempDir();
    git(r, 'init', '-q', '-b', 'main');
    ecrire(r, 'cadence.yaml', 'analyse:\n  - name: lint\n    command: "echo []"\n    format: eslint-json\n');
    if (plan) ecrire(r, '.cadence/raf.yaml', 'lots:\n  - id: L801\n    title: analyse\n    status: done\n  - id: L1294\n    title: tri des tests\n    status: wip\n');
    ecrire(r, 'test/analyse-l801.test.ts');
    expect((await analyse(r, '--init')).code).toBe(0);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base'); git(r, 'checkout', '-qb', 'lot');
    return r;
  }

  it('neuf : une ligne, code 0, reprise parmi les lignes à relire ; déjà là au départ, ou retiré de l\'arbre : rien', async () => {
    const r = await depot();
    ecrire(r, 'test/analyse-l801.test.ts', '// modifié\n'); ecrire(r, 'test/tri-l1294.test.ts'); ecrire(r, 'test/tri.test.ts');
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'feat(L1294): x');
    const { code, lignes } = await analyse(r, '--contre', 'main');
    expect(code).toBe(0);
    expect(lignes).toEqual([`${LIGNE_TEST_DE_LOT}test/tri-l1294.test.ts (L1294) : ranger ses cas dans le fichier de test du module touché, ou le nommer d'après ce module`]);
    expect(lignesARelire(lignes[0])).toEqual(lignes);
    rmSync(join(r, 'test/tri-l1294.test.ts'));
    expect((await analyse(r, '--contre', 'main')).lignes).toEqual([]);
  });

  it('sans --contre, sans plan natif, pour un seul outil ou à l\'écriture d\'une base : rien n\'est dit', async () => {
    const r = await depot(); ecrire(r, 'test/tri-l1294.test.ts'); git(r, 'add', '-A'); git(r, 'commit', '-qm', 'x');
    expect((await analyse(r)).lignes).toEqual([]);
    expect((await analyse(r, '--contre', 'main', '--outil', 'lint')).lignes).toEqual([]);
    expect((await analyse(r, '--ecrire', '--contre', 'main')).lignes).toEqual([]);
    const s = await depot(false); ecrire(s, 'test/tri-l1294.test.ts'); git(s, 'add', '-A'); git(s, 'commit', '-qm', 'x');
    expect(await analyse(s, '--contre', 'main')).toEqual({ code: 0, lignes: [] });
  });
});
