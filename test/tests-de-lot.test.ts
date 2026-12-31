// scripts/tests-de-lot.mjs (L1294, D-131) : un NOUVEAU fichier de test au nom d'un lot du plan est signalé, par `cadence analyse --contre` et par la
// porte de ce dépôt (test/qualite-l462.test.ts, R9). Noms réels : ceux de test/ et v2/test/ de ce dépôt au 30-12, contre les ids de .cadence/raf.yaml.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { direTestsDeLot, idsDuPlan, LIGNE_TEST_DE_LOT, LIGNE_TESTS_DE_LOT_INCONNUS, testsDeLot } from '../scripts/tests-de-lot.mjs';
import { lotDuPlan } from '../scripts/nouveautes-du-run.mjs';
import { PLAN_LEGACY, planLoader } from '../src/plan/plan-config.js';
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

// Revue du 30-12 (défaut 1, second avis 2, cas voisins 1 à 6) : les ids étaient lus par un motif de ligne (« - id: » indenté de deux espaces) dans
// .cadence/raf.yaml puis l'ancien emplacement (PLAN_LEGACY) du worktree. Le moyen a changé : le plan actif (celui que `planLoader` charge) est lu en YAML et son champ
// `id` rendu tel quel, dans l'arbre jugé et dans les autres worktrees du dépôt. Chaque forme vient d'un plan que le projet écrit déjà dans ses tests.
describe('les ids viennent du champ id du plan actif, lu en YAML : les mêmes que raf et que le run', () => {
  const ecrire = (r: string, f: string, t: string) => { mkdirSync(dirname(join(r, f)), { recursive: true }); writeFileSync(join(r, f), t); };
  const projet = (fichiers: Record<string, string>) => { const r = tempDir(); for (const [f, t] of Object.entries(fichiers)) ecrire(r, f, t); return r; };
  const dites = (r: string, ...touches: string[]) => {
    const l: string[] = [];
    direTestsDeLot((x) => l.push(x), r, { mode: 'verifier' }, { touches: () => touches, existe: () => false });
    return l;
  };
  const deRaf = (r: string) => planLoader(r)().lots().map((x) => x.id);
  const BLOC = 'project: demo\nprefix: L\nlots:\n  - id: L1\n    title: Un lot\n    status: todo\n';

  // chaque lecteur du plan natif, sur le même lot écrit des deux façons : raf (planLoader), le run (lotDuPlan), l'analyse (idsDuPlan)
  it.each([
    ['en bloc', BLOC],
    ['compact (test/migrate.test.ts:9)', 'project: demo\nprefix: L\nlots:\n  - { id: L1, title: Un lot, status: todo }\n'],
    ['liste sans indentation (test/review.test.ts:77)', 'version: 1\nproject: x\nprefix: L\nlots:\n- id: L1\n  title: a\n  status: todo\n'],
    ['le titre avant l\'id', 'lots:\n  - title: Un lot\n    id: L1\n    status: todo\n'],
    ['id entre guillemets, suivi d\'un commentaire', 'lots:\n  - id: "L1" # le premier\n    title: Un lot\n    status: todo\n'],
  ])('%s : L1 pour les trois lecteurs, et son fichier de test est signalé', (_, plan) => {
    const r = projet({ '.cadence/raf.yaml': plan });
    expect([deRaf(r), [lotDuPlan(r, 'L1')?.id], idsDuPlan(r)]).toEqual([['L1'], ['L1'], ['L1']]);
    expect(dites(r, 'test/panier-l1.test.ts')).toEqual([expect.stringContaining('test/panier-l1.test.ts (L1)')]);
  });

  it('une racine relative (`.` à la porte) est lue comme la même racine absolue, par les trois lecteurs', () => {
    const r = projet({ '.cadence/raf.yaml': BLOC }), rel = relative(process.cwd(), r);
    expect([deRaf(rel), [lotDuPlan(rel, 'L1')?.id], idsDuPlan(rel)]).toEqual([['L1'], ['L1'], ['L1']]);
    expect(dites(rel, 'test/panier-l1.test.ts')).toEqual(dites(r, 'test/panier-l1.test.ts'));
  });

  it('un lot ajouté par raf à un plan sans indentation de liste est lu (test/review.test.ts:77)', () => {
    const r = projet({ '.cadence/raf.yaml': 'version: 1\nproject: x\nprefix: L\nlots:\n- id: L1\n  title: a\n  status: todo\n' });
    const p = planLoader(r)(); p.add('b', '2026-09-28'); p.save();
    expect(idsDuPlan(r)).toEqual(deRaf(r));
    expect(dites(r, 'test/b-l2.test.ts')).toEqual([expect.stringContaining('(L2)')]);
  });

  it('plan: suivi/plan.yaml (test/plan-dossier-cache.test.ts:187) et plan.path : le plan désigné est lu, pas un .cadence/raf.yaml resté là', () => {
    const lot = (id: string) => `lots:\n  - id: ${id}\n    title: Panier\n    status: todo\n`;
    const r = projet({ 'cadence.yaml': 'plan: suivi/plan.yaml\n', 'suivi/plan.yaml': lot('L8') });
    expect(idsDuPlan(r)).toEqual(deRaf(r));
    expect(dites(r, 'test/panier-l8.test.ts')).toEqual([expect.stringContaining('(L8)')]);
    const s = projet({ 'cadence.yaml': `plan:\n  path: ${PLAN_LEGACY}\n`, [PLAN_LEGACY]: lot('L8'), '.cadence/raf.yaml': lot('L3') });
    expect(idsDuPlan(s)).toEqual(deRaf(s));
    expect(dites(s, 'test/cache-l3.test.ts', 'test/panier-l8.test.ts')).toEqual([expect.stringContaining('(L8)')]);
  });

  it('un id à croisillon (plan.idPattern, test/add-id-pris-l828.test.ts:34) est lu entier : GH#42 n\'est pas « GH » suivi d\'un commentaire', () => {
    const r = projet({ 'cadence.yaml': 'plan:\n  idPattern: "GH#[0-9]+"\n', '.cadence/raf.yaml': 'lots: []\n' });
    const p = planLoader(r)(); p.add('Export', '2026-12-30', { id: 'GH#42' }); p.save();
    expect(idsDuPlan(r)).toEqual(['GH#42']);
    expect(dites(r, 'test/gh.test.ts')).toEqual([]);
    expect(dites(r, 'test/export-gh#42.test.ts')).toEqual([expect.stringContaining('(GH#42)')]);
  });

  it('sans plan natif (aucun plan, plan d\'un autre outil, plan hérité que raf ne lit plus) : aucun id, rien n\'est dit', () => {
    expect(dites(projet({}), 'test/panier-l1.test.ts')).toEqual([]);
    const autre = projet({ 'cadence.yaml': 'plan:\n  path: suivi.yaml\n  lots: items\n  fields:\n    id: key\n', 'suivi.yaml': 'items:\n  - key: L1\n    id: L1\n' });
    expect(dites(autre, 'test/panier-l1.test.ts')).toEqual([]);
    expect(dites(projet({ [PLAN_LEGACY]: BLOC }), 'test/panier-l1.test.ts')).toEqual([]);
  });

  it('un cadence.yaml ou un plan qui ne se lit pas : les ids sont dits inconnus, avec le fichier, au lieu de « rien à signaler »', () => {
    const casse = projet({ 'cadence.yaml': 'plan: [\n', '.cadence/raf.yaml': BLOC });
    expect(dites(casse, 'test/panier-l1.test.ts')).toEqual([expect.stringMatching(new RegExp(`^${LIGNE_TESTS_DE_LOT_INCONNUS}cadence\\.yaml ne se lit pas`))]);
    const plan = projet({ '.cadence/raf.yaml': 'lots:\n  - id: L1\n   title: décalé\n' });
    expect(dites(plan, 'test/panier-l1.test.ts')).toEqual([expect.stringMatching(new RegExp(`^${LIGNE_TESTS_DE_LOT_INCONNUS}\\.cadence/raf\\.yaml ne se lit pas`))]);
    expect(lignesARelire(dites(plan, 'test/panier-l1.test.ts')[0])).toHaveLength(1);
    expect(dites(plan)).toEqual([]); // aucun fichier de test neuf : rien à vérifier, rien à dire
  });

  // Revue du 30-12, défaut 1 : `raf add` ne commite jamais ; le worktree d'un run part de HEAD, sans le lot (v2/test/run-references-lot-l1276.test.ts:91).
  it('lot ajouté par raf add sans commit dans l\'arbre principal : la porte jouée dans le worktree du run le connaît', async () => {
    const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
    const r = join(tempDir(), 'depot'), wt = join(dirname(r), 'wt');
    mkdirSync(r); git(r, 'init', '-q', '-b', 'main');
    ecrire(r, 'cadence.yaml', 'analyse:\n  - name: lint\n    command: "echo []"\n    format: eslint-json\n');
    ecrire(r, '.cadence/raf.yaml', BLOC);
    expect(await main(['--init'], { cwd: r, out: () => {}, err: () => {} })).toBe(0);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
    const p = planLoader(r)(); p.add('panier', '2026-12-30'); p.save(); // raf add : écrit, jamais commité
    expect(git(r, 'status', '--porcelain')).toContain('.cadence/raf.yaml');
    git(r, 'worktree', 'add', '-q', '-b', 'cadence/run-x', wt, 'HEAD');
    expect(readFileSync(join(wt, '.cadence/raf.yaml'), 'utf8')).not.toContain('L2');
    ecrire(wt, 'test/panier-l2.test.ts', '//\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-qm', 'feat(L2): panier');
    const l: string[] = [];
    expect(await main(['--contre', 'main'], { cwd: wt, out: (x: string) => l.push(x), err: (x: string) => l.push(x) })).toBe(0);
    expect(l.join('\n').split('\n').filter((x) => x.startsWith(LIGNE_TEST_DE_LOT))).toEqual([expect.stringContaining('test/panier-l2.test.ts (L2)')]);
  });

  // Relecture du 31-12 : le lead travaille aussi dans un worktree du dépôt (scripts/runs-du-lot.mjs : run lancé depuis `.bb-<projet>-<lot>`).
  it('lot ajouté par raf add sans commit dans un worktree du lead, d\'où part celui du run : connu aussi', async () => {
    const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
    const r = join(tempDir(), 'depot'), lead = join(dirname(r), 'lead'), wt = join(dirname(r), 'wt');
    mkdirSync(r); git(r, 'init', '-q', '-b', 'main');
    ecrire(r, 'cadence.yaml', 'analyse:\n  - name: lint\n    command: "echo []"\n    format: eslint-json\n');
    ecrire(r, '.cadence/raf.yaml', BLOC);
    expect(await main(['--init'], { cwd: r, out: () => {}, err: () => {} })).toBe(0);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
    git(r, 'worktree', 'add', '-q', '-b', 'chantier', lead, 'HEAD');
    const p = planLoader(lead)(); p.add('panier', '2026-12-31'); p.save();
    git(lead, 'worktree', 'add', '-q', '-b', 'cadence/run-x', wt, 'HEAD');
    ecrire(wt, 'test/panier-l2.test.ts', '//\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-qm', 'feat(L2): panier');
    const l: string[] = [];
    expect(await main(['--contre', 'main'], { cwd: wt, out: (x: string) => l.push(x), err: (x: string) => l.push(x) })).toBe(0);
    expect(l.join('\n').split('\n').filter((x) => x.startsWith(LIGNE_TEST_DE_LOT))).toEqual([expect.stringContaining('test/panier-l2.test.ts (L2)')]);
  });

  // Relecture du 31-12 : là où raf refuse la clé `plan:` ou le plan (src/plan/plan-config.ts, src/plan/plan.ts), l'analyse le dit, sans chemin absolu.
  it.each([
    ['plan: 42', 'plan: 42\n', BLOC, 'cadence.yaml : plan doit être un chemin ou un objet'],
    ['plan.chemin, clé inconnue', 'plan:\n  chemin: suivi/plan.yaml\n', BLOC, 'cadence.yaml : plan.chemin inconnu'],
    ['plan.path vide', 'plan:\n  path: ""\n', BLOC, 'cadence.yaml : plan.path est vide'],
    ['plan de racine scalaire', 'name: x\n', '42\n', '.cadence/raf.yaml : la racine doit être un objet'],
  ])('%s : raf refuse, l\'analyse dit les ids non vérifiés et pourquoi', (_, config, plan, raison) => {
    const r = projet({ 'cadence.yaml': config, '.cadence/raf.yaml': plan });
    expect(() => deRaf(r)).toThrow(raison.split(' : ')[1]);
    const l = dites(r, 'test/panier-l1.test.ts');
    expect(l).toEqual([expect.stringMatching(new RegExp(`^${LIGNE_TESTS_DE_LOT_INCONNUS}${raison.replace(/[.]/g, '\\.')}( \\(attendu : .*\\))?$`))]);
    expect(l[0]).not.toContain(r); // le fichier est nommé depuis la racine du projet
  });

  it('projet dans un sous-dossier d\'un dépôt : le plan de la racine du dépôt n\'est pas le sien', () => {
    const r = projet({ '.cadence/raf.yaml': BLOC.replace('L1', 'L3'), 'app/cadence.yaml': 'name: app\n', 'app/.cadence/raf.yaml': BLOC.replace('L1', 'L8') });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: r });
    expect(deRaf(join(r, 'app'))).toEqual(['L8']);
    expect(dites(join(r, 'app'), 'test/cache-l3.test.ts', 'test/cache-l8.test.ts')).toEqual([expect.stringContaining('test/cache-l8.test.ts (L8)')]);
  });

  it('racine atteinte par un lien symbolique : le plan illisible est dit une fois', () => {
    const r = projet({ 'vrai/.cadence/raf.yaml': 'lots:\n  - id: L1\n    id: L2\n' });
    symlinkSync(join(r, 'vrai'), join(r, 'lien'));
    expect(dites(join(r, 'lien'), 'test/a-l1.test.ts')).toHaveLength(1);
  });
});
