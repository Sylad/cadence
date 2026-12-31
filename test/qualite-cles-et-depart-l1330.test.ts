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
