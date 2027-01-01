// L1293 : la porte rapide est active sur ce dépôt. Ses chemins existent ; les tests qui relisent tout le dépôt (structure, budgets, imports, paquet publié)
// sont joués à chaque fois par la règle `**` de bounds ; la porte de livraison, elle, joue toujours la suite entière.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { choisir, ensemble, etapeTests, lirePorteRapide } from '../scripts/porte-rapide.mjs';
import { enumerationsDuDepot } from './enumerations-depot.js';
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
/** Les lignes de `r` que budget.test.ts compte, tous modules confondus : v2/src et v2/hooks. */
const comptees = (r: string) => git(r, 'ls-files', 'v2/src', 'v2/hooks').split('\n').filter((f) => /\.(ts|mjs)$/.test(f) && !f.endsWith('.d.ts'))
  .reduce((n, f) => n + readFileSync(join(r, f), 'utf8').split('\n').length, 0);
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();

describe('L1293 — run.fastGate de ce dépôt', () => {
  it('la clé est active, sa commande se dérive de porte.test', () => {
    expect(lirePorteRapide(YAML.run, YAML.porte, 'cadence.yaml')).toMatchObject({ command: 'npx vitest related --run {files}', dir: '.' });
  });

  it('chaque motif de full désigne au moins un fichier suivi ; chaque test toujours joué existe, une seule fois', () => {
    const suivis = git(RACINE, 'ls-files').split('\n');
    expect(YAML.run.fastGate.full.filter((m) => !suivis.some(ensemble([m])))).toEqual([]);
    const declares = YAML.bounds.flatMap((b) => b.tests ?? []);
    expect(declares.filter((t) => !existsSync(join(RACINE, t)))).toEqual([]);
    expect(new Set(TOUJOURS).size).toBe(TOUJOURS.length);
    expect(TOUJOURS.length).toBeGreaterThan(30);
    // Ceux-ci lisent un dossier entier (scripts/fumee/, docs/specs/, plugins/cadence/, test/) que rien d'autre ne rattache à eux
    expect(TOUJOURS).toEqual(expect.arrayContaining(['retraits-3-1-0-l1040-t1', 'probe-l574-empreintes-comportement', 'plugin-installe-l1079',
      'probe-L630-famille-verify'].map((t) => `test/${t}.test.ts`)));
  });

  // Revue de L1293 (30-12, second avis et cas voisins 3 à 7) : sur ces fichiers de vrais lots, la liste de la passe précédente laissait de côté le test
  // qui relit le dépôt, écarté comme doublon du cliquet ou pour sa durée. Dernière ligne : la porte rouge de L1119 (18-12, état de run de dark-blue).
  it.each([
    ['src/porte/porte-lente.ts', 'probe-L485-bords'], ['src/porte/porte-lente.ts', 'retrait-vagues-l851'],
    ['docs/porte.md', 'golden-master-l1032'], ['agents/ux-reviewer.md', 'golden-master-version-montee-l1106'],
    ['src/lead/lead.ts', 'build-dist'], ['scripts/qualite-fusion.mjs', 'probe-L539-bords'], ['.github/workflows/tests.yml', 'release-ci-l698'],
    ['src/lead/lead.ts', 'mise-en-service'], ['src/lead/lead.ts', 'demarrage-lead'], ['knip.json', 'qualite-l483'], ['knip.json', 'qualite-l484'],
    ['evals/deliver-sha/prompt.md', 'eval-lot-l755'], ['templates/salle/salle.js', 'salle-rayures-l1210'],
    // relecture du 30-12 : ces deux tests servent la page par le serveur de la salle ou par test/salle-navigateur.ts, sans citer son dossier
    ['templates/salle/salle.js', 'salle-t5-l1126'], ['templates/salle/salle.css', 'salle-revue-l1126'],
  ])('un lot qui touche %s joue test/%s.test.ts, qui relit le dépôt sans l\'importer', (touche, test) => {
    expect(existsSync(join(RACINE, touche)), touche).toBe(true);
    const choix = choisir(RACINE, [touche], [], lirePorteRapide(YAML.run, YAML.porte, 'cadence.yaml')!, YAML);
    expect(choix.fichiers).toContain(`test/${test}.test.ts`);
  });

  // Relecture du 30-12 : chercher les tests qui citent `templates/salle` en oubliait huit, qui servent ces pages par le serveur ou par un montage.
  // La règle ne s'appuie plus sur le texte des tests : elle nomme tous les fichiers test/salle-*.test.ts, et celui qui s'ajoute doit y entrer.
  it('la règle templates/salle/** nomme tous les tests test/salle-*.test.ts suivis', () => {
    const regle = YAML.bounds.find((b) => b.paths.includes('templates/salle/**'))!.tests!;
    const salle = git(RACINE, 'ls-files', 'test').split('\n').filter((f) => /^test\/salle-.*\.test\.ts$/.test(f));
    expect(salle.length).toBeGreaterThan(20);
    expect(salle.filter((f) => !regle.includes(f))).toEqual([]);
  });

  // Relecture du 30-12 : ces tests tiennent une liste à partir d'un dossier. Un fichier ajouté à ce dossier ne les sélectionnait pas : rouge à la livraison.
  it.each([
    ['test/salle-neuf.test.ts', 'test/porte-rapide-active-l1293.test.ts'],
    ['v2/src/run/neuf.ts', 'v2/test/agents-lecture-l1125.test.ts'],
    ['v2/src/run/neuf.ts', 'v2/test/perimetre-l1090.test.ts'],
    // L1393 : CI de main rouge le 01-01 (run GitHub 53157020189, sha 719a6959d) sur test/copies-tenues.test.ts, ajouté par L1389 ; la porte du lot était verte
    ['test/copies-tenues.test.ts', 'test/fichiers-joues-l1003.test.ts'],
    ['v2/test/neuf.test.ts', 'test/porte-rapide-active-l1293.test.ts'],
    ['src/salle/neuf.ts', 'test/salle-l1126.test.ts'],
  ])('un lot qui ajoute %s joue %s, qui relit ce dossier', (ajoute, test) => {
    const choix = choisir(RACINE, [ajoute], [], lirePorteRapide(YAML.run, YAML.porte, 'cadence.yaml')!, YAML);
    expect(choix.fichiers).toContain(test);
  });

  it('un lot factice casse une règle de structure sans toucher le test : rouge à la porte rapide, que la sélection par imports laissait verte', () => {
    // Le vrai v2/test/budget.test.ts, sur v2/src, v2/hooks et v2/budget.json de ce dépôt : la règle que L1085 et L1262 ont cassée (portes rouges de décembre).
    const r = tempDir(), commit = (m: string) => { git(r, 'add', '-A'); git(r, 'commit', '-qm', m); return git(r, 'rev-parse', 'HEAD'); };
    const copies = git(RACINE, 'ls-files', 'v2/src', 'v2/hooks', 'v2/budget.json', '.cadence', 'v2/test/budget.test.ts', 'v2/test/budget-base.ts', 'scripts', 'package.json');
    for (const f of copies.split('\n').filter((x) => existsSync(join(RACINE, x)))) {
      mkdirSync(dirname(join(r, f)), { recursive: true });
      writeFileSync(join(r, f), readFileSync(join(RACINE, f)));
    }
    // un test propre au lot : sans lui la sélection serait vide, et la porte rapide se replierait sur la suite complète. Le fichier du lot est hors de
    // v2/src et de v2/hooks : il ne prend aucune ligne aux budgets, dont la marge est le plus souvent nulle (revue de L1293 : 122 commits de main sur 201
    // avaient moins de 2 lignes de marge sur `run` ; au commit 6dafd5043, une seule, et le plafond du noyau atteint dès qu'un fichier s'ajoute à v2/src).
    writeFileSync(join(r, 'v2/lot-factice.ts'), 'export const un = 1;\n');
    writeFileSync(join(r, 'v2/test/lot-factice.test.ts'), "import { expect, it } from 'vitest';\nimport { un } from '../lot-factice.js';\nit('un', () => expect(un).toBe(1));\n");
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
    const avant = comptees(r);
    writeFileSync(join(r, 'v2/lot-factice.ts'), 'export const un = 1; // sage\n');
    commit('lot sage');
    expect(comptees(r)).toBe(avant); // le lot sage ne pèse rien : il reste vert quand le budget est au chiffre exact
    const sage = jouer(YAML.bounds);
    expect(sage.code, sage.sortie).toBe(0);
    expect(sage.sortie).toMatch(/Test Files +2 passed/);
    writeFileSync(join(r, 'v2/src/run/lot-factice-trop.ts'), '// une ligne de trop\n'.repeat(marge(r) + 5));
    commit('lot qui dépasse le budget du module run');
    const casse = jouer(YAML.bounds);
    expect(casse.code, casse.sortie).not.toBe(0);
    expect(casse.sortie).toMatch(/FAIL .*budget\.test\.ts/);
    const sansRegle = jouer(YAML.bounds.filter((b) => !b.paths.includes('**')));
    expect(sansRegle.sortie).toMatch(/Test Files +1 passed/); // le seul test lié : la règle cassée ne se voyait qu'à la livraison
    expect(sansRegle.code, sansRegle.sortie).toBe(0);
  });
});

describe('L1393 — un test qui énumère test/, v2/test/ ou src/ est dans la règle ** de bounds', () => {
  const lus = enumerationsDuDepot(RACINE);
  const manquants = (regle: string[]) => [...new Set(lus.filter((e) => !regle.includes(e.fichier)).map((e) => e.fichier))];

  it('aucun ne manque', () => {
    const dits = lus.filter((e) => !TOUJOURS.includes(e.fichier)).map((e) => `${e.fichier} (énumère ${e.dossier}/, appel en ${e.appel})`);
    expect(dits, 'la porte rapide ne jouerait pas ces tests quand un lot ajoute un fichier au dossier : les ajouter à `paths: [\'**\']` de bounds, dans cadence.yaml').toEqual([]);
  });

  it('chacun retiré de la règle est nommé, lui seul', () => {
    const noms = [...new Set(lus.map((e) => e.fichier))];
    // ce test-ci (par son aide), celui de la CI rouge, une fonction récursive, un glob, un dossier passé à une aide de test/ ; relecture du 01-01 :
    // une fonction passée telle quelle à flatMap (L768, L493) et `__dirname` (L485) n'étaient pas lus
    expect(noms).toEqual(expect.arrayContaining(['porte-rapide-active-l1293', 'fichiers-joues-l1003', 'git-tampon-l1215', 'salle-l1126', 'retrait-vagues-l850',
      'porte-sans-attente-creneau-l768', 'probe-L493-vite-devdependency', 'probe-L485-bords'].map((t) => `test/${t}.test.ts`)));
    for (const n of noms) expect(manquants(TOUJOURS.filter((t) => t !== n))).toEqual([n]);
  });

  it('l\'appel cité est la ligne du readdir ou du glob, même dans une aide du test', () => {
    const [fichier, ligne] = lus.find((e) => e.fichier === 'test/retrait-vagues-l850.test.ts')!.appel.split(':');
    expect(fichier).toBe('test/declarations-vivantes.ts');
    for (const [f, l] of [[fichier, ligne], ...lus.map((e) => e.appel.split(':'))]) expect(readFileSync(join(RACINE, f), 'utf8').split('\n')[Number(l) - 1], `${f}:${l}`).toMatch(/readdir|glob|opendir/i);
  });

  /** Les dossiers énumérés par un dépôt factice dont `test/a.test.ts` contient `code` (et `test/aide.ts`, `aide`). */
  const dossiers = (code: string, aide = '') => {
    const r = tempDir();
    mkdirSync(join(r, 'test'));
    writeFileSync(join(r, 'test/a.test.ts'), code);
    writeFileSync(join(r, 'test/aide.ts'), aide);
    return enumerationsDuDepot(r).map((e) => `${e.fichier} ${e.dossier}`);
  };
  it.each([
    ['chemin relatif', "readdirSync('src')", ['src']],
    ['sous-dossier', "readdirSync(join(process.cwd(), 'src/inquisition'))", ['src']],
    ['import renommé', "import { readdirSync as lire } from 'node:fs';\nlire('v2/test')", ['v2/test']],
    ['promesse', "import * as fs from 'node:fs/promises';\nawait fs.readdir(new URL('../src', import.meta.url).pathname)", ['src']],
    ['fileURLToPath', "const r = fileURLToPath(new URL('..', import.meta.url));\nreaddirSync(`${r}/src`)", ['src']],
    ['boucle', "for (const d of ['docs', 'test', 'src']) readdirSync(join(import.meta.dirname, '..', d))", ['src', 'test']],
    ['racine, récursif', "readdirSync(process.cwd(), { recursive: true })", ['src', 'test', 'v2/test']],
    ['racine, à plat', "readdirSync(process.cwd())", []],
    ['fonction passée telle quelle', "const lister = (d: string): string[] => readdirSync(join(process.cwd(), d));\n['src', 'docs', 'test'].flatMap(lister)", ['src', 'test']],
    ['__dirname', "readdirSync(join(__dirname, '..', 'src'))", ['src']],
    ['URL sans pathname', "readdirSync(new URL('../src/', import.meta.url))", ['src']],
    ['it.each', "it.each(['src', 'docs'])('%s', (d) => { readdirSync(d); });\nit.each([['a', 'test']])('%s', (n, d) => { readdirSync(d); })", ['src', 'test']],
    ['chemin rendu par une fonction', "function chemin(d: string) { return join(process.cwd(), d); }\nreaddirSync(chemin('src'))", ['src']],
    ['chemin dans un objet', "const D = { code: 'src' };\nreaddirSync(D.code)", ['src']],
    ['import dynamique renommé', "const { readdirSync: lire } = await import('node:fs');\nlire('src')", ['src']],
    ['recursive en variable', "const recursive = true;\nreaddirSync('.', { recursive })", ['src', 'test', 'v2/test']],
    ['glob et cwd', "globSync('*.test.ts', { cwd: join(process.cwd(), 'test') })", ['test']],
    ['glob à accolades', "globSync('{src,v2/test}/**/*.ts')", ['src', 'v2/test']],
    ['glob sur tout', "glob('**/*.ts')", ['src', 'test', 'v2/test']],
    ['glob ailleurs', "globSync('docs/**/*.md'); globSync('src/cli.ts')", []],
    ['données d\'un test', "readdirSync('test/fixtures/alpha'); globSync('test/fixtures/**')", []],
    ['nom voisin', "readdirSync('src-vieux'); readdirSync('docs/src')", []],
    ['dossier temporaire', "const src = join(tempDir(), 'src');\nreaddirSync(src)", []],
    ['script écrit dans une chaîne (test/analyse-l801.test.ts)', "ecrire(`const fichiers = readdirSync('src').filter((f) => f.endsWith('.js'));`) // readdirSync('src')", []],
  ])('forme lue : %s', (_nom, code, attendus) => {
    expect(dossiers(code).sort()).toEqual(attendus.map((d) => `test/a.test.ts ${d}`));
  });

  it('une aide de test/ : le test qui lui passe le dossier est nommé ; un dossier fixé dans l\'aide nomme ceux qui l\'importent', () => {
    const appel = "import { lister } from './aide.js';\nlister(join(process.cwd(), 'src'))";
    expect(dossiers(appel, 'export function lister(d: string) { return readdirSync(d); }')).toEqual(['test/a.test.ts src']);
    expect(dossiers("import { lister } from './aide.js';\nlister()", "export const lister = () => readdirSync('src');")).toEqual(['test/a.test.ts src']);
    expect(dossiers("lister('src')", 'export function lister(d: string) { return readdirSync(d); }')).toEqual([]); // pas importée
  });
});

describe('L1293 — la page de mesure (docs/mesures/porte-rapide-l838.md) dit ce que la revue du lot a montré', () => {
  const PAGE = readFileSync(join(RACINE, 'docs/mesures/porte-rapide-l838.md'), 'utf8');
  const lignes = PAGE.split('\n').map((l) => l.split('|').map((c) => c.trim()));
  /** Les lots cités dans la cellule `n` des lignes de tableau dont la première cellule est exactement `titre`. */
  const lots = (titre: string, n: number) => lignes.filter((l) => l[1] === titre).flatMap((l) => l[n]?.match(/L\d+/g) ?? []);

  // Source : cas voisins 8, 9 et 10 de la revue de L1293 (30-12), chacun prouvé par une commande sur les commits 96dbc8caf, 5e2bdc151 et fbf961ec5^..60ecc52f8.
  it('L1203 n’est pas compté manqué (un de ses rouges est sélectionné), L1090 n’est pas compté vu par la sélection (rouge joué par la seule relance de package.json)', () => {
    expect(lots('**Manqué**', 3)).not.toContain('L1203');
    expect(lots('Vu par la sélection', 3)).toContain('L1203');
    expect(lots('Vu par la sélection', 3)).not.toContain('L1090');
    expect(lots('**Manqué**', 3)).toContain('L1090');
  });

  // Relecture du 30-12 : la mesure de L1231 (707 fichiers de test) n'est pas non plus celle de sa sélection (514) : elle sort des tableaux.
  it('L1231 ne figure ni parmi les lots qui touchent package.json ni dans un autre tableau des temps', () => {
    expect(lignes.findIndex((l) => l[1]?.includes('touche') && l[1].includes('package.json'))).toBeGreaterThan(-1);
    expect(lignes.filter((l) => l[1] === 'L1231')).toEqual([]);
    expect(PAGE).toMatch(/L1231[^|\n]*est retiré/);
  });

  // Source : second avis de la revue de L1293 (défaut 2) : le tableau des 26 portes venait de mini-blue, pas de Big-Blue.
  it('la machine de chaque tableau est nommée', () => {
    expect(PAGE).toContain('#### dark-blue : 35 portes rouges');
    expect(PAGE).toContain('#### mini-blue : 26 portes rouges');
    expect(PAGE).toContain('#### Big-Blue : 26 portes rouges');
    expect(existsSync(join(RACINE, 'docs/mesures/porte-rapide-l1293-rejeu.mjs'))).toBe(true);
  });

  // Ce que la page et docs/config.md affirment de vitest (forceRerunTriggers par défaut) : sous un dossier pointé comme `.cadence-run/`, package.json ne relance pas tout.
  it('vitest ne sélectionne pas un test sans lien quand related reçoit package.json sous un dossier pointé ; hors dossier pointé, si', async () => {
    const { createVitest } = await import('vitest/node');
    const base = tempDir();
    const selection = async (dossier: string) => {
      const root = join(base, dossier);
      mkdirSync(join(root, 'test'), { recursive: true });
      writeFileSync(join(root, 'package.json'), '{}\n');
      writeFileSync(join(root, 'test/a.test.ts'), 'export {};\n');
      const v = await createVitest('test', { configLoader: 'runner', config: false, watch: false, cache: false, root, related: [join(root, 'package.json')] });
      try { return (await v.getRelevantTestSpecifications(['test/a.test.ts'])).length; } finally { await v.close(); }
    };
    expect(await selection('.cadence-run/run')).toBe(0);
    // le témoin n'a de sens que si le dossier temporaire n'est pas lui-même sous un dossier pointé
    if (!base.split('/').some((seg) => seg.startsWith('.'))) expect(await selection('hors/run')).toBe(1);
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
