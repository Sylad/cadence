// L1293 : la porte rapide est active sur ce dépôt. Ses chemins existent ; les tests qui relisent tout le dépôt (structure, budgets, imports, paquet publié)
// sont joués à chaque fois par la règle `**` de bounds ; la porte de livraison, elle, joue toujours la suite entière.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ensemble, etapeTests, lirePorteRapide } from '../scripts/porte-rapide.mjs';
import { porte, porteJouee } from './gate-sans-reprise.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const RACINE = join(import.meta.dirname, '..');
const YAML = parse(readFileSync(join(RACINE, 'cadence.yaml'), 'utf8')) as {
  porte: { test: string }; run: { fastGate: { full: string[] } }; bounds: { paths: string[]; tests?: string[] }[];
};
const TOUJOURS = YAML.bounds.find((b) => b.paths.includes('**'))!.tests!;
/** Les lignes que le module run de v2 peut encore prendre dans `r`, lues dans v2/budget.json (budget.test.ts compte de même : split sur les fins de ligne). */
function marge(r: string): number {
  const budget = JSON.parse(readFileSync(join(r, 'v2/budget.json'), 'utf8')) as { noyau: { modules: { run: number } } };
  const fichiers = git(r, 'ls-files', 'v2/src/run').split('\n').filter((f) => /\.(ts|mjs)$/.test(f) && !f.endsWith('.d.ts'));
  return Math.max(0, budget.noyau.modules.run - fichiers.reduce((n, f) => n + readFileSync(join(r, f), 'utf8').split('\n').length, 0));
}
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();

describe('L1293 — run.fastGate de ce dépôt', () => {
  it('la clé est active, sa commande se dérive de porte.test', () => {
    expect(lirePorteRapide(YAML.run, YAML.porte, 'cadence.yaml')).toMatchObject({ command: 'npx vitest related --run {files}', dir: '.' });
  });

  it('chaque motif de full désigne au moins un fichier suivi ; chaque test toujours joué existe, une seule fois', () => {
    const suivis = git(RACINE, 'ls-files').split('\n');
    expect(YAML.run.fastGate.full.filter((m) => !suivis.some(ensemble([m])))).toEqual([]);
    expect(TOUJOURS.filter((t) => !existsSync(join(RACINE, t)))).toEqual([]);
    expect(new Set(TOUJOURS).size).toBe(TOUJOURS.length);
    expect(TOUJOURS.length).toBeGreaterThan(30);
    // Ceux-ci lisent un dossier entier (scripts/fumee/, docs/specs/, plugins/cadence/, test/) que rien d'autre ne rattache à eux
    expect(TOUJOURS).toEqual(expect.arrayContaining(['retraits-3-1-0-l1040-t1', 'probe-l574-empreintes-comportement', 'plugin-installe-l1079',
      'probe-L630-famille-verify'].map((t) => `test/${t}.test.ts`)));
  });

  it('un lot factice casse une règle de structure sans toucher le test : rouge à la porte rapide, que la sélection par imports laissait verte', () => {
    // Le vrai v2/test/budget.test.ts, sur v2/src, v2/hooks et v2/budget.json de ce dépôt : la règle que L1085 et L1262 ont cassée (portes rouges de décembre).
    const r = tempDir(), commit = (m: string) => { git(r, 'add', '-A'); git(r, 'commit', '-qm', m); return git(r, 'rev-parse', 'HEAD'); };
    const copies = git(RACINE, 'ls-files', 'v2/src', 'v2/hooks', 'v2/budget.json', '.cadence', 'v2/test/budget.test.ts', 'v2/test/budget-base.ts', 'scripts', 'package.json');
    for (const f of copies.split('\n').filter((x) => existsSync(join(RACINE, x)))) {
      mkdirSync(dirname(join(r, f)), { recursive: true });
      writeFileSync(join(r, f), readFileSync(join(RACINE, f)));
    }
    // un test propre au lot : sans lui la sélection serait vide, et la porte rapide se replierait sur la suite complète
    writeFileSync(join(r, 'v2/src/run/lot-factice.ts'), 'export const un = 1;\n');
    writeFileSync(join(r, 'v2/test/lot-factice.test.ts'), "import { expect, it } from 'vitest';\nimport { un } from '../src/run/lot-factice.js';\nit('un', () => expect(un).toBe(1));\n");
    writeFileSync(join(r, '.gitignore'), 'node_modules\n');
    symlinkSync(join(RACINE, 'node_modules'), join(r, 'node_modules'));
    git(r, 'init', '-q', '-b', 'main');
    const depart = commit('base');
    const cfg = lirePorteRapide(YAML.run, YAML.porte, 'cadence.yaml');
    const jouer = (bounds: unknown) => {
      const { commandes, ciblee } = etapeTests(r, depart, cfg, { bounds }, [YAML.porte.test]);
      expect(ciblee).toBe(true);
      const p = spawnSync('bash', ['-c', commandes.join(' && ')], { cwd: r, encoding: 'utf8', env: { ...process.env, VITEST: '', NO_COLOR: '1' } });
      return { code: p.status, sortie: `${p.stdout}${p.stderr}` };
    };
    writeFileSync(join(r, 'v2/src/run/lot-factice.ts'), 'export const un = 1; // sage\n');
    commit('lot sage');
    const libre = marge(r);
    const sage = jouer(YAML.bounds);
    expect(sage.code, sage.sortie).toBe(0);
    expect(sage.sortie).toMatch(/Test Files +2 passed/);
    writeFileSync(join(r, 'v2/src/run/lot-factice.ts'), `export const un = 1;\n${'// une ligne de trop\n'.repeat(libre + 5)}`);
    commit('lot qui dépasse le budget du module run');
    const casse = jouer(YAML.bounds);
    expect(casse.code, casse.sortie).not.toBe(0);
    expect(casse.sortie).toMatch(/FAIL .*budget\.test\.ts/);
    const sansRegle = jouer(YAML.bounds.filter((b) => !b.paths.includes('**')));
    expect(sansRegle.sortie).toMatch(/Test Files +1 passed/); // le seul test lié : la règle cassée ne se voyait qu'à la livraison
    expect(sansRegle.code, sansRegle.sortie).toBe(0);
  });
});

describe('L1293 — la porte de livraison ne change pas', () => {
  it('cadence verify --gate joue build et porte.test en entier quand run.fastGate est déclaré', async () => {
    const r = await porte({ gateYaml: 'run:\n  fastGate:\n    command: echo ciblee {files}\n' });
    expect(r.code, r.text).toBe(0);
    porteJouee(r);
    expect(r.text).not.toContain('ciblee');
  });
});
