import { readdirSync, readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { lireKnip, perimetres } from '../scripts/qualite.mjs';

// L1102 (suite de L832) : knip lit v2 (sources, lanceur, hooks, scripts Node, tests), ESLint lit v2/bin, v2/hooks et les
// scripts Node de v2/scripts. Les fichiers sont relevés sur le disque, indépendamment des motifs : un fichier ajouté
// plus tard dans un de ces dossiers sans être couvert rougit ici, pas en silence dans la mesure.
const REPO = join(import.meta.dirname, '..');
const knip = JSON.parse(readFileSync(join(REPO, 'knip.json'), 'utf8')) as { entry: string[]; project: string[]; ignore: string[] };

const dossier = (d: string, ext: string) => readdirSync(join(REPO, d)).filter((f) => f.endsWith(ext) && !f.endsWith('.d.mts')).map((f) => `${d}/${f}`);
const recursif = (d: string, ext: string) => (readdirSync(join(REPO, d), { recursive: true }) as string[])
  .map((f) => `${d}/${f.split('\\').join('/')}`).filter((f) => f.endsWith(ext));
const couvert = (f: string, motifs: string[]) => motifs.some((m) => matchesGlob(f, m.replace(/!$/, '')));
const production = (motifs: string[]) => motifs.filter((m) => m.endsWith('!'));

/** Les fichiers Node de v2 hors src/ : le lanceur, les hooks et les scripts .mjs (les .d.mts sont des déclarations). */
const LANCEURS_V2 = () => [...dossier('v2/bin', '.js'), ...dossier('v2/hooks', '.mjs'), ...dossier('v2/scripts', '.mjs')];

describe('L1102 — ESLint lit v2/bin, v2/hooks et les scripts Node de v2/scripts', () => {
  it('chaque lanceur, hook et script de v2 reçoit les règles de taille et le max-len du cliquet', async () => {
    const eslint = new ESLint({ cwd: REPO });
    const fichiers = LANCEURS_V2();
    expect(fichiers).toEqual(expect.arrayContaining(['v2/bin/cadence2.js', 'v2/hooks/lecture.mjs', 'v2/hooks/lecture-obligatoire.mjs']));
    for (const f of fichiers) {
      const config = await eslint.calculateConfigForFile(join(REPO, f));
      expect({ f, regles: Object.keys(config?.rules ?? {}).filter((r) => ['max-lines', 'cadence/max-len', 'sonarjs/cognitive-complexity'].includes(r)) })
        .toEqual({ f, regles: expect.arrayContaining(['max-lines', 'cadence/max-len', 'sonarjs/cognitive-complexity']) });
    }
  });

  it('les tests de v2 restent hors de la mesure ESLint, comme ceux de la racine', async () => {
    const eslint = new ESLint({ cwd: REPO });
    const config = await eslint.calculateConfigForFile(join(REPO, 'v2/test/budget.test.ts'));
    expect(config?.rules?.['max-lines']).toBeUndefined();
  });
});

describe('L1102 — knip lit v2', () => {
  it('chaque source de v2/src et chaque lanceur, hook et script Node de v2 est un fichier de production du projet', () => {
    const fichiers = [...recursif('v2/src', '.ts'), ...LANCEURS_V2()];
    expect(fichiers.length).toBeGreaterThan(50);
    expect(fichiers.filter((f) => !couvert(f, production(knip.project)))).toEqual([]);
  });

  it('les entrées de production : v2/src/cli.ts (que v2/bin charge par ../dist/cli.js), le lanceur, les hooks et les scripts', () => {
    expect(readFileSync(join(REPO, 'v2/bin/cadence2.js'), 'utf8')).toContain("'../dist/cli.js'");
    expect(['v2/src/cli.ts', ...LANCEURS_V2()].filter((f) => !couvert(f, production(knip.entry)))).toEqual([]);
  });

  it('les tests de v2 et leurs aides sont au projet et en entrée, sans le suffixe de production', () => {
    const tests = recursif('v2/test', '.ts').filter((f) => !f.includes('/fixtures/') && !f.includes('/fond/'));
    expect(tests.filter((f) => !couvert(f, knip.project))).toEqual([]);
    expect(tests.filter((f) => f.endsWith('.test.ts') && !couvert(f, knip.entry))).toEqual([]);
    expect(knip.entry.concat(knip.project).filter((m) => m.startsWith('v2/test/') && m.endsWith('!'))).toEqual([]);
  });

  it('le périmètre des directives knip-tag compte v2, déclarations .d.mts exclues', () => {
    const lus = perimetres(REPO, [], {})['knip-tag'];
    expect(lus).toEqual(expect.arrayContaining(['v2/src/cli.ts', 'v2/hooks/lecture.mjs', 'v2/bin/cadence2.js', 'v2/test/budget.test.ts']));
    expect(lus.filter((f: string) => f.endsWith('.d.mts'))).toEqual([]);
    expect(lus.filter((f: string) => f.includes('node_modules'))).toEqual([]);
  });

  it('un même nom de fichier sous src/ et v2/src/ donne deux clés distinctes, jamais une somme', () => {
    const mesure = lireKnip({ files: [], issues: [{ file: 'src/cli.ts', exports: [{ name: 'a' }] }, { file: 'v2/src/cli.ts', exports: [{ name: 'a' }, { name: 'b' }] }] }, REPO);
    expect(mesure).toEqual({ 'knip|src/cli.ts|exports': 1, 'knip|v2/src/cli.ts|exports': 2 });
  });
});
