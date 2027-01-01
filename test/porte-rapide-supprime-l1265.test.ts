// L1265 (#98 du compte pro) : avec run.fastGate, tout fichier supprimé ou déplacé faisait jouer la suite complète (1 027 s mesurées chez le pro pour un test
// feuille, chiffre du titre du lot dans .cadence/raf.yaml). Seule la suppression de tests que rien n'importe ni ne cite l'évite maintenant ; toute autre la
// joue, comme avant : les lecteurs d'un fichier quelconque ne se trouvent pas tous (relecture de f38c6f99a).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { AVANCE, choisir, etapeApresAvance, etapeTests, RIEN_A_JOUER, selectionner } from '../scripts/porte-rapide.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
const CFG = { command: 'npx vitest related --run {files}', dir: '.', full: ['cadence.yaml'] };

/** Un dépôt fait de ces fichiers, commités ; rend la racine et le sha de départ du lot. */
function depot(fichiers: Record<string, string>): { r: string; depart: string } {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main');
  for (const [f, t] of Object.entries({ 'cadence.yaml': 'porte:\n  test: npx vitest run\n', 'test/reste.test.ts': 'reste\n', ...fichiers })) { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), t); }
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
  return { r, depart: git(r, 'rev-parse', 'HEAD') };
}
/** Le lot : ces fichiers supprimés, ceux-là écrits, le tout commité. */
function lot(r: string, supprimes: string[], ecrits: Record<string, string> = {}) {
  for (const f of supprimes) rmSync(join(r, f));
  for (const [f, t] of Object.entries(ecrits)) { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), t); }
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'lot');
}
/** La sélection d'un lot qui supprime `f` d'un dépôt fait de `fichiers`. */
function supprimer(f: string, fichiers: Record<string, string>, cfg = CFG) {
  const { r, depart } = depot({ [f]: 'x\n', ...fichiers });
  lot(r, [f]);
  return selectionner(r, depart, cfg);
}

const FEUILLE = 'test/feuille-l11.test.ts';
const BASE = { 'src/a.ts': 'x\n', 'test/a.test.ts': "import '../src/a';\n", [FEUILLE]: "it('seul', () => {});\n", 'docs/guide.md': 'guide\n' };
const RETRAIT = ` — 1 test(s) supprimé(s) ou déplacé(s) (${FEUILLE}) que rien n'importe ni ne cite`;

describe('L1265 : un test que rien n\'importe ni ne cite, supprimé, ne fait plus jouer la suite complète', () => {
  it('le cas mesuré : le lot ne supprime que ce test : aucun test à jouer, pas de suite complète, la ligne nomme le fichier', () => {
    const { r, depart } = depot(BASE);
    lot(r, [FEUILLE]);
    expect(selectionner(r, depart, CFG)).toEqual({ fichiers: [], commande: RIEN_A_JOUER, retires: [FEUILLE] });
    expect(etapeTests(r, depart, CFG, {}, ['npx vitest run'])).toEqual({ commandes: [RIEN_A_JOUER], ciblee: true,
      ligne: `porte rapide (run.fastGate) : aucun test à jouer${RETRAIT} ; la suite complète se joue à la porte de livraison (cadence verify --gate)` });
    expect(execFileSync('bash', ['-c', RIEN_A_JOUER], { cwd: r, encoding: 'utf8' })).toBe('');
  });

  it('avec du code touché : les tests touchés par le code, la ligne dit la suppression ; après un vrai rebase disjoint (L1149) aussi', () => {
    const { r, depart } = depot(BASE);
    git(r, 'checkout', '-q', '-b', 'lot');
    lot(r, [FEUILLE], { 'src/a.ts': 'y\n' });
    expect(selectionner(r, depart, CFG)).toEqual({ fichiers: ['src/a.ts'], commande: 'npx vitest related --run src/a.ts', retires: [FEUILLE] });
    expect(etapeTests(r, depart, CFG, {}, ['npx vitest run']).ligne).toBe(`porte rapide (run.fastGate) : tests touchés par 1 fichier(s) du lot ; la suite complète se joue à la porte de livraison (cadence verify --gate)${RETRAIT}`);
    git(r, 'checkout', '-q', 'main'); lot(r, [], { 'docs/guide.md': 'guide 2\n' });
    git(r, 'checkout', '-q', 'lot'); git(r, 'rebase', '-q', 'main');
    const a = etapeApresAvance(r, depart, null, { porte: { test: 'npx vitest run' } }, ['npx vitest run']);
    expect(a.ciblee).toBe(true);
    expect(a.ligne).toBe(`${AVANCE} : tests touchés par 2 fichier(s), ceux du lot et ceux arrivés sur la cible ; la porte avait jugé le lot avant le rebase${RETRAIT}`);
    expect(a.commandes[0]).toContain('vitest related --run docs/guide.md src/a.ts');
  });

  it('voisins de même nom : ni feuille-l118, ni autre-feuille-l11, ni un texte qui dit « feuille-l11 » sans « .test » ne le retiennent', () => {
    const s = supprimer(FEUILLE, { 'test/feuille-l118.test.ts': 'x\n', 'docs/voisins.md': 'Tests : test/feuille-l118.test.ts, `test/autre-feuille-l11.spec.ts`.\n',
      'test/liste.test.ts': "import './feuille-l118.test';\n// le lot feuille-l11 testé ailleurs\n" });
    expect(s).toMatchObject({ fichiers: [], commande: RIEN_A_JOUER });
  });
});

describe('L1265 : toute autre suppression joue la suite complète (relecture de f38c6f99a)', () => {
  const NON_TEST = /^fichier supprimé ou déplacé \(.*\) : les tests qui l'importaient ne se trouvent plus par le diff$/;

  it('défaut 2 : une donnée citée par un catalogue JSON que du code importe ; un alias « imports » de package.json', () => {
    const s = supprimer('sud.txt', { 'catalogue.json': '["sud.txt"]', 'lire.mjs': "import noms from './catalogue.json';\n" });
    expect(s.motif).toMatch(NON_TEST);
    expect(supprimer('src/b.mjs', { 'package.json': '{ "imports": { "#b": "./src/b.mjs" } }\n' }).motif).toMatch(NON_TEST);
  });

  it('défaut 3 et voisins : un fichier chargé par convention (vitest.config, jest.config, conftest, setup), avec fastGate: true seul', () => {
    for (const f of ['vitest.config.ts', 'vitest.workspace.ts', 'jest.config.js', 'conftest.py', 'test/setup-env.ts', 'package.json', 'tsconfig.json'])
      expect(supprimer(f, { 'test/a.test.mjs': "it('a', () => {})\n" }).motif, f).toMatch(NON_TEST);
  });

  it('défaut Codex 1 et voisins : un index que le dossier charge (json, ts, js, __init__.py, mod.rs)', () => {
    for (const f of ['data/index.json', 'data/index.ts', 'data/index.js', 'pkg/__init__.py', 'src/net/mod.rs'])
      expect(supprimer(f, { 'a.test.cjs': 'require("./data")\n' }).motif, f).toMatch(NON_TEST);
  });

  it('pages, données, instantanés, feuilles de style, code : même sans aucune citation', () => {
    for (const f of ['docs/guide.md', 'changelog.d/fragment.md', 'fiches/sud.txt', 'test/__snapshots__/a.test.ts.snap', 'styles/_b.scss', 'pkg/outil.go', 'src/b.ts', 'test/outils.ts'])
      expect(supprimer(f, {}).motif, f).toMatch(NON_TEST);
  });

  it('un test et un autre fichier supprimés ensemble : suite complète', () => {
    const { r, depart } = depot(BASE);
    lot(r, [FEUILLE, 'docs/guide.md']);
    expect(selectionner(r, depart, CFG).motif).toMatch(NON_TEST);
  });

  it('défauts 4 et Codex 2 : un test supprimé encore cité ou importé (commentaire, page, JSON, sans extension, .js, classe par son nom, module Python), où que soit le lecteur', () => {
    const cas: [string, string, string][] = [
      [FEUILLE, 'outil.mjs', '// Tests : feuille-l11.test.ts\n'],
      [FEUILLE, 'docs/releasing.md', 'Tests : `test/feuille-l11.test.ts`.\n'],
      [FEUILLE, 'liste.json', '["test/feuille-l11.test.ts"]\n'],
      [FEUILLE, 'test/liste.test.ts', "import './feuille-l11.test';\n"],
      [FEUILLE, 'test/liste.test.ts', "await import('./feuille-l11.test.js');\n"],
      ['app/ParentTest.java', 'app/FilsTest.java', 'class FilsTest extends ParentTest {}\n'],
      ['tests/test_base.py', 'tests/test_un.py', 'from tests.test_base import f\n'],
    ];
    for (const [f, lecteur, texte] of cas)
      expect(supprimer(f, { [lecteur]: texte }).motif, texte).toBe(`fichier supprimé ou déplacé (${f}) : encore importé ou cité par ${lecteur}`);
    const v2 = supprimer('v2/test/x.test.ts', { 'docs/releasing.md': 'v2/test/x.test.ts\n' }, { ...CFG, dir: 'v2' });
    expect(v2.motif).toBe('fichier supprimé ou déplacé (v2/test/x.test.ts) : encore importé ou cité par docs/releasing.md');
  });

  it('color.ui=always, .gitattributes qui dit le lecteur binaire : la citation est vue quand même', () => {
    for (const attribut of ['-diff', 'binary']) {
      const { r, depart } = depot({ [FEUILLE]: 'x\n', 'outil.mjs': '// feuille-l11.test.ts\n', '.gitattributes': `*.mjs ${attribut}\n` });
      git(r, 'config', 'color.ui', 'always'); git(r, 'config', 'color.grep', 'always');
      lot(r, [FEUILLE]);
      expect(selectionner(r, depart, CFG).motif, attribut).toBe(`fichier supprimé ou déplacé (${FEUILLE}) : encore importé ou cité par outil.mjs`);
    }
  });

  it('le dossier du test disparaît avec lui ; un lien symbolique y mène ; hors de dir ; fichier de full ; git en échec', () => {
    expect(supprimer('test/e2e/seul.test.ts', { 'test/a.test.ts': 'x\n' }).motif).toMatch(/le dossier test\/e2e a disparu avec lui/);
    const { r } = depot({ 'test/vrai.test.ts': 'x\n', 'test/a.test.ts': "import './alias';\n" });
    symlinkSync('vrai.test.ts', join(r, 'test/alias.ts')); lot(r, []);
    const d = git(r, 'rev-parse', 'HEAD');
    lot(r, ['test/vrai.test.ts']);
    expect(selectionner(r, d, CFG).motif).toBe('fichier supprimé ou déplacé (test/vrai.test.ts) : encore importé ou cité par test/alias.ts');
    expect(supprimer(FEUILLE, { 'front/a.test.ts': 'x\n', 'test/b.test.ts': 'x\n' }, { ...CFG, dir: 'front' }).motif).toMatch(/est hors de run\.fastGate\.dir \(front\)$/);
    expect(supprimer(FEUILLE, { 'test/b.test.ts': 'x\n' }, { ...CFG, full: ['test/**'] }).motif).toBe(`${FEUILLE} supprimé ou déplacé (run.fastGate.full)`);
    const c = depot({ [FEUILLE]: 'x\n' });
    writeFileSync(join(c.r, '.git', 'index'), 'cassé');
    expect(choisir(c.r, [], [FEUILLE], CFG).motif).toMatch(/ses lecteurs ne se lisent pas \(.*index/s);
  });

  it('un fichier touché absent du disque avec un test supprimé : ce n\'est pas « rien à jouer »', () => {
    const { r } = depot({ 'test/feuille.test.ts': 'x\n' });
    rmSync(join(r, 'test/feuille.test.ts'));
    expect(choisir(r, ['src/neuf.ts'], ['test/feuille.test.ts'], CFG).motif).toBe('aucun fichier touché par le lot n\'est sur le disque');
  });
});

describe('L1265 : les écrits de suivi (plan, carte, journal des versions) ne comptent pas comme citation', () => {
  const CITE = 'Tests : test/feuille-l11.test.ts\n';

  it('un test feuille cité dans .cadence/ (plan, carte, demandes), changelog.d/ et CHANGELOG.md reste ciblé', () => {
    const s = supprimer(FEUILLE, { '.cadence/raf.yaml': CITE, '.cadence/carte.md': CITE, '.cadence/demandes/D-1.json': CITE, 'changelog.d/fragment.md': CITE, 'CHANGELOG.md': CITE });
    expect(s).toEqual({ fichiers: [], commande: RIEN_A_JOUER, retires: [FEUILLE] });
  });

  it('cité aussi ailleurs (script, package.json, config, page de docs, commentaire, même nom hors de la racine) : suite complète, le motif ne nomme que ce lecteur', () => {
    for (const lecteur of ['scripts/outil.mjs', 'package.json', 'vitest.config.ts', 'docs/guide.md', 'src/a.ts', 'docs/CHANGELOG.md', 'docs/changelog.d/x.md', 'plan.yaml'])
      expect(supprimer(FEUILLE, { '.cadence/raf.yaml': CITE, [lecteur]: CITE }).motif, lecteur).toBe(`fichier supprimé ou déplacé (${FEUILLE}) : encore importé ou cité par ${lecteur}`);
  });

  it('le plan déclaré par plan: hors de .cadence/ (chaîne ou { path }) ne compte pas non plus', () => {
    for (const plan of ['suivi/plan.yaml', './suivi/plan.yaml', { path: 'suivi/plan.yaml' }]) {
      const { r, depart } = depot({ [FEUILLE]: 'x\n', 'suivi/plan.yaml': CITE });
      lot(r, [FEUILLE]);
      expect(selectionner(r, depart, CFG, { plan }), JSON.stringify(plan)).toEqual({ fichiers: [], commande: RIEN_A_JOUER, retires: [FEUILLE] });
      expect(selectionner(r, depart, CFG).motif).toMatch(/cité par suivi\/plan\.yaml$/);
    }
  });
});

describe('L1265 : bounds vaut aussi pour les fichiers retirés (relecture, défaut 1)', () => {
  const YAML = (tests: string[]) => ({ bounds: [{ paths: ['test/**'], tests }] });
  const FICHIERS = { [FEUILLE]: 'x\n', 'garde/liste.test.ts': "readdirSync('test')\n" };

  it('un test supprimé d\'un dossier qu\'une règle de bounds surveille : le test déclaré est joué, pas « rien à jouer »', () => {
    const { r, depart } = depot(FICHIERS);
    lot(r, [FEUILLE]);
    expect(selectionner(r, depart, CFG, YAML(['garde/liste.test.ts']))).toEqual({ fichiers: ['garde/liste.test.ts'], commande: 'npx vitest related --run garde/liste.test.ts', retires: [FEUILLE],
      ajouts: [{ fichier: FEUILLE, bornes: 1, cite: 0 }], touches: 0 }); // L1244 : la ligne dit d'où vient chaque test
    // après un vrai rebase disjoint aussi : la porte rejouée garde le test déclaré
    const a = etapeApresAvance(r, depart, null, { porte: { test: 'npx vitest run' }, ...YAML(['garde/liste.test.ts']) }, ['npx vitest run']);
    expect(a.commandes[0]).toContain('vitest related --run garde/liste.test.ts');
  });

  it('le test déclaré est hors de run.fastGate.dir, ou n\'est plus sur le disque : suite complète, jamais écarté en silence', () => {
    const { r, depart } = depot({ 'front/test/x.test.ts': 'x\n', 'front/test/y.test.ts': 'y\n', 'garde/liste.test.ts': 'l\n' });
    lot(r, ['front/test/x.test.ts']);
    for (const t of ['garde/liste.test.ts', 'front/test/parti.test.ts']) {
      const s = selectionner(r, depart, { ...CFG, dir: 'front' }, { bounds: [{ paths: ['front/test/**'], tests: [t] }] });
      expect(s.motif, t).toBe(`fichier supprimé ou déplacé (front/test/x.test.ts) : ${t}, que bounds déclare pour lui, n'est pas jouable depuis run.fastGate.dir (front)`);
    }
  });
});

describe('L1265 et L1244 ensemble : un test feuille supprimé et une page de docs.sync touchée', () => {
  const YAML = { docs: { sync: [{ paths: ['src/**'], docs: ['docs/guide.md'] }] } };
  const LECTEUR = { 'test/page.test.ts': "readFileSync('docs/guide.md')\n" };
  const joue = (ecrits: Record<string, string>) => {
    const { r, depart } = depot({ ...BASE, ...LECTEUR });
    lot(r, [FEUILLE], { 'docs/guide.md': 'guide 2\n', ...ecrits });
    return etapeTests(r, depart, CFG, YAML, ['npx vitest run']);
  };

  it('avec du code : la page n\'ajoute pas son lecteur, la ligne dit les deux raisons', () => {
    const e = joue({ 'src/a.ts': 'y\n' });
    expect(e.ciblee).toBe(true);
    expect(e.ligne).toContain('docs/guide.md : 1 test(s) qui le citent non joués [docs.sync]');
    expect(e.ligne).toContain(RETRAIT);
  });

  it('sans code : le lecteur de la page est repris, ni suite complète ni « rien à jouer »', () => {
    const e = joue({});
    expect(e.ciblee).toBe(true);
    expect(e.commandes[0]).toContain('vitest related --run docs/guide.md test/page.test.ts');
    expect(e.ligne).toContain(RETRAIT);
  });
});

describe('L1265 : sur ce dépôt, tel qu\'il est suivi par git', () => {
  // la racine vient de ce fichier, pas du dossier courant ; sans dépôt git (paquet publié, archive), il n'y a rien à lire : le cas est sauté
  const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
  it.skipIf(!existsSync(join(RACINE, '.git')))('un test au nom tiré au sort, que rien ne peut citer, ne joue rien ; v2/test/run-outils.ts, qui n\'est pas un test, joue tout', () => {
    const feuille = `test/${randomUUID()}.test.ts`;
    expect(choisir(RACINE, [], [feuille], CFG)).toEqual({ fichiers: [], commande: RIEN_A_JOUER, retires: [feuille] });
    expect(choisir(RACINE, [], ['v2/test/run-outils.ts'], CFG).motif).toMatch(/ne se trouvent plus par le diff$/);
  });
});
