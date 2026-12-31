// L1330, relecture du 31-12 (sha 200fd11b3). D1 : un fichier raccourci de 368 à 360 colonnes, base à 357, était annoncé « 357 → 360 » au journal et par la
// fusion. D2 et voisins : un chemin qui contient « | » était coupé au premier, d'où « fichier que ce lot ne touche pas » à tort, ou la hausse d'un autre
// fichier reprise au journal. D3 : la fusion taisait une première longueur inscrite dans la base.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { afterAll, describe, expect, it } from 'vitest';
import { jugerOutil, lignesARelire } from '../scripts/analyse.mjs';
import { fusionner } from '../scripts/qualite-fusion.mjs';
import { appliquer, BASELINE, lireBase, lireEslint, lireRef, mesurerLongueurs, serialiser, type Mesure, type Ref } from '../scripts/qualite.mjs';
import { cleanupTempDirs, gitRepo, PAR_MESURE_QUALITE_MS, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const REPO = fileURLToPath(new URL('..', import.meta.url));
const F = 'scripts/x.mjs';
const max = (f: string, regle = 'cadence/max-len') => `eslint|${f}|${regle}|total`;
/** Un fichier dont une ligne tient `n` colonnes de code au-delà de 160. */
const long = (n: number) => `let x = 0;\n${'x'.padEnd(155 + n, ' ')}+= 1;\nconsole.log(x);\n`;
const base = (n: number, f = F): Mesure => ({ [`eslint|${f}|cadence/max-len`]: n, [max(f)]: n });

/** Un dépôt avec le vrai ESLint : `depart` sur main (le fichier F et la base), puis une branche de lot. */
function depot(depart: { fichier: number; base: Mesure }) {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  const commit = (sujet: string, fichiers: Record<string, string>) => {
    for (const [f, c] of Object.entries(fichiers)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), c); }
    git('add', '-A'); git('commit', '-qm', sujet);
  };
  cpSync(join(REPO, 'eslint.config.mjs'), join(dir, 'eslint.config.mjs'));
  symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'));
  commit('depart', { '.gitignore': 'node_modules\n', 'package.json': '{"type":"module"}\n', [F]: long(depart.fichier), [BASELINE]: serialiser(depart.base) });
  git('checkout', '-qB', 'main'); git('checkout', '-qb', 'lot');
  /** La fusion puis la porte, comme cadence run les joue. */
  const jouer = () => {
    const ref = lireRef(dir, 'main');
    const fusion = fusionner(dir, ref).texte;
    const porte = appliquer(dir, 'verifier', mesurerLongueurs(dir, [F]), ref);
    return { fusion, porte, journal: lignesARelire(porte.texte), baseEcrite: () => readFileSync(join(dir, BASELINE), 'utf8') };
  };
  return { dir, commit, jouer };
}

describe('L1330 D1 : une hausse que le lot n\'a pas faite n\'est pas la sienne, même dans un fichier qu\'il touche', () => {
  it.each([
    ['raccourci de 368 à 360, sans repasser sous la base', long(360), 360],
    ['modifié sans changer sa longueur', `${long(368)}// plus\n`, 368],
  ])('%s : la porte le signale avec sa raison, ni le journal ni la fusion', { timeout: 2 * PAR_MESURE_QUALITE_MS }, (_, contenu, mesure) => {
    const d = depot({ fichier: 368, base: base(357) });
    d.commit('feat(L2): lot', { [F]: contenu });
    const r = d.jouer();
    expect(r.porte.code, r.porte.texte).toBe(0);
    expect(r.porte.texte).toContain(`  ${max(F)} : 357 → ${mesure} — pas plus long qu'au départ du lot`);
    expect(r.journal).toEqual([]);
    expect(r.fusion).not.toContain('À surveiller');
  });

  it('un fichier long au départ sans clé de base, raccourci : rien au journal ni à la fusion', { timeout: 2 * PAR_MESURE_QUALITE_MS }, () => {
    const d = depot({ fichier: 8, base: {} });
    d.commit('feat(L2): lot', { [F]: long(5) });
    const r = d.jouer();
    expect(r.porte.texte).toContain(`  ${max(F)} : 0 → 5 — pas plus long`);
    expect(r.journal).toEqual([]);
    expect(r.fusion).not.toContain('À surveiller');
  });

  it('allongé au-delà du départ : toujours dit, contre la base, à la porte, au journal et à la fusion', { timeout: 2 * PAR_MESURE_QUALITE_MS }, () => {
    const d = depot({ fichier: 368, base: base(357) });
    d.commit('feat(L2): lot', { [F]: long(369) });
    const r = d.jouer();
    expect(r.journal).toEqual([`À surveiller : ${max(F)} : 357 → 369`]);
    expect(r.fusion).toContain(`  ${max(F)} : 357 → 369`);
    expect(r.porte.texte).not.toContain('pas plus long');
  });

  it('une base que le lot a relevée en raccourcissant est son fait : reprise', { timeout: 2 * PAR_MESURE_QUALITE_MS }, () => {
    const d = depot({ fichier: 368, base: base(357) });
    d.commit('feat(L2): lot', { [F]: long(360), [BASELINE]: serialiser(base(360)) });
    const porte = appliquer(d.dir, 'verifier', mesurerLongueurs(d.dir, [F]), lireRef(d.dir, 'main'));
    expect(lignesARelire(porte.texte)).toEqual([`À surveiller : ${max(F)} : 357 → 360`]);
  });

  it('départ qu\'ESLint ne peut pas lire : la hausse reste au journal, le code ne change pas', { timeout: 2 * PAR_MESURE_QUALITE_MS }, () => {
    const d = depot({ fichier: 368, base: base(357) });
    const illisible = (ref: Ref): Ref => ({ ...ref, contenu: () => `${long(368)}const (\n` });
    d.commit('feat(L2): lot', { [F]: long(360) });
    const porte = appliquer(d.dir, 'verifier', mesurerLongueurs(d.dir, [F]), illisible(lireRef(d.dir, 'main')));
    expect(porte.code).toBe(0);
    expect(lignesARelire(porte.texte)).toEqual([`À surveiller : ${max(F)} : 357 → 360`]);
  });
});

describe('L1330 D2 et voisins : un chemin qui contient « | » se lit en entier', () => {
  const eslint = new ESLint({ cwd: REPO });
  const mesurer = async (chemin: string, texte: string) => lireEslint(await eslint.lintText(texte, { filePath: join(REPO, chemin) }), REPO);
  const lignes = (n: number) => `let x = 0;\n${'x++;\n'.repeat(n - 2)}console.log(x);\n`;
  const porte = (m: Mesure, mode: 'verifier' | 'migrer', ref: Ref, ecrite = ref.base!) => {
    const dir = tempDir();
    writeFileSync(join(dir, BASELINE), serialiser(ecrite));
    return { ...appliquer(dir, mode, m, ref), dir };
  };

  it.each(['src/a|b.ts', 'src/a|total.ts', 'src/a|lignes|b.ts'])('%s allongé par le lot : au journal, jamais « non touché »', { timeout: PAR_MESURE_QUALITE_MS }, async (f) => {
    const depart = lireBase(REPO);
    const r = porte({ ...depart, ...await mesurer(f, long(4)) }, 'verifier', { nom: 'main', base: depart, touches: () => [f] });
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).not.toContain('ne touche pas');
    expect(lignesARelire(r.texte)).toContain(`À surveiller : ${max(f)} : 0 → 4`);
  });

  it('--migrer vers « src/apres|suite.ts » : le fichier est au lot, sa longueur reste hors base', { timeout: PAR_MESURE_QUALITE_MS }, async () => {
    const [f, g] = ['src/avant.ts', 'src/apres|suite.ts'];
    const depart = await mesurer(f, lignes(401));
    const ref = { nom: 'main', base: depart, touches: () => [f, g], existe: (p: string) => p === f, contenu: (p: string) => (p === f ? lignes(401) : null) };
    const r = porte(await mesurer(g, lignes(402)), 'migrer', ref);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).not.toContain('ne touche pas');
    expect(lignesARelire(r.texte)).toContain(`À surveiller : ${max(g, 'max-lines')} : 0 → 402`);
  });

  it('--migrer : une règle bloquante d\'un fichier à « | » passe sous le crédit de sa source, comme pour tout fichier', () => {
    const [f, g] = ['src/avant.ts', 'src/apres|suite.ts'];
    const complexite = (chemin: string): Mesure => ({ [`eslint|${chemin}|complexity`]: 1, [max(chemin, 'complexity')]: 16 });
    const ref = { nom: 'main', base: complexite(f), touches: () => [f, g], existe: (p: string) => p === f, contenu: (p: string) => (p === f ? 'if (a) {}\n' : null) };
    const dir = tempDir();
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, g), 'if (a) {}\n');
    writeFileSync(join(dir, BASELINE), serialiser(complexite(f)));
    const r = appliquer(dir, 'migrer', complexite(g), ref);
    expect(r.code, r.texte).toBe(0);
    expect(lireBase(dir)).toEqual(complexite(g));
  });

  it('« src/route.ts|archive.ts » non touché à côté de « src/route.ts » touché : hors journal', { timeout: PAR_MESURE_QUALITE_MS }, async () => {
    const [f, g] = ['src/route.ts', 'src/route.ts|archive.ts'];
    const depart = lireBase(REPO);
    const r = porte({ ...depart, ...await mesurer(g, lignes(401)) }, 'verifier', { nom: 'main', base: depart, touches: () => [f] });
    expect(r.texte).toContain(`${max(g, 'max-lines')} : 0 → 401 — fichier que ce lot ne touche pas`);
    expect(lignesARelire(r.texte).filter((l) => l.includes(g))).toEqual([]);
  });

  it('la base de « scripts/qualite.mjs|copie.mjs » relevée ne donne pas au lot la hausse de « scripts/qualite.mjs »', () => {
    const [vrai, copie] = ['scripts/qualite.mjs', 'scripts/qualite.mjs|copie.mjs'];
    const depart = base(358, vrai);
    const ecrite = { ...depart, ...base(4, copie) };
    const r = porte({ ...ecrite, ...base(368, vrai) }, 'verifier', { nom: 'main', base: depart, touches: () => [BASELINE] }, ecrite);
    expect(r.code, r.texte).toBe(0);
    expect(lignesARelire(r.texte)).toEqual([`À surveiller : ${max(copie)} : 0 → 4`]);
  });

  it('la fusion lit le chemin entier : un fichier à « | » non touché reprend main, un fichier touché garde sa hausse', () => {
    const [touche, autre] = ['scripts/a|b.mjs', 'scripts/x.mjs|c.mjs'];
    const d = depot({ fichier: 3, base: { ...base(3), ...base(9, autre) } });
    d.commit('feat(L2): lot', { [F]: long(2), [touche]: long(4), [BASELINE]: serialiser({ ...base(3), ...base(1, autre) }) });
    const r = fusionner(d.dir, { ...lireRef(d.dir, 'main'), existe: () => true });
    expect(lireBase(d.dir)).toEqual({ ...base(3), ...base(9, autre) });
    expect(r.texte).toContain(`  ${max(touche)} : 0 → 4`);
  });

  // le cliquet de `cadence analyse` passe par les mêmes lecteurs : un fichier de la base du départ absent de l'arbre (généré) y est reconnu par son chemin entier
  it.each(['gen/a|b.ts|TS1', 'gen/a|b.ts|TS1|total', 'gen/a|b.ts|duplication|lignes'])('analyse : la clé « %s » d\'un fichier généré reste connue', (cle) => {
    const outil = { name: 't', baseline: 'b.json', dir: '.', format: 'tsc', command: 'true', configs: [] };
    const depart = { [cle]: 1 };
    const dir = tempDir();
    writeFileSync(join(dir, outil.baseline), serialiser(depart));
    const ref = { nom: 'main', base: {}, config: () => serialiser(depart), existe: () => false, contenu: () => null, analyse: [outil] };
    const r = jugerOutil(dir, outil, 'verifier', depart, ref);
    expect(r.code, r.texte).toBe(0);
  });

  it('les clés de la base de ce dépôt se découpent comme avant : aucun chemin n\'y contient « | »', () => {
    const cles = Object.keys(lireBase(REPO));
    expect(cles.length).toBeGreaterThan(100);
    const depart = lireBase(REPO);
    const r = porte(depart, 'verifier', { nom: 'main', base: depart, touches: () => [] });
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).not.toContain('À surveiller');
  });
});

describe('L1330 D3 : la fusion dit la longueur que le lot inscrit pour la première fois', () => {
  it.each([
    ['inscrite à sa mesure', 5, 5, 5, ''],
    ['inscrite au-dessus de sa mesure', 9, 5, 9, ` — écrit dans ${BASELINE}, la mesure est 5`],
    ['inscrite sous sa mesure', 3, 5, 5, ''],
  ])('%s : « 0 → n », comme la porte', { timeout: 2 * PAR_MESURE_QUALITE_MS }, (_, ecrite, mesure, dite, raison) => {
    const d = depot({ fichier: 0, base: {} });
    d.commit('feat(L2): première longueur', { [F]: long(mesure), [BASELINE]: serialiser(base(ecrite)) });
    const r = d.jouer();
    expect(r.fusion).toContain(`  ${max(F)} : 0 → ${dite}`);
    expect(r.journal).toEqual([`À surveiller : ${max(F)} : 0 → ${dite}${raison}`]);
  });

  it('base inscrite sous la mesure d\'un fichier que le lot raccourcit : la fusion dit la même hausse que la porte', { timeout: 2 * PAR_MESURE_QUALITE_MS }, () => {
    const d = depot({ fichier: 8, base: {} });
    d.commit('feat(L2): première longueur', { [F]: long(5), [BASELINE]: serialiser(base(3)) });
    const r = d.jouer();
    expect(r.journal).toEqual([`À surveiller : ${max(F)} : 0 → 5`]);
    expect(r.fusion).toContain(`  ${max(F)} : 0 → 5`);
  });
});
