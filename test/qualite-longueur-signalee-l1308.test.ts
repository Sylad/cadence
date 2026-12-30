// L1308 (D-136) : la longueur d'une ligne ou d'un fichier est signalée, elle ne refuse plus. Chiffres réels : le 30-12 à 16 h 20, L1266 (#99) a été
// refusé parce que la somme des colonnes au-delà de 160 de v2/src/run/run.ts passait de 1007 à 1011 ; les clés et les valeurs de ce fichier
// (1007, 1 et 424) sont celles de qualite-baseline.json ce jour-là. Le code mort, les doublons et la complexité refusent comme avant.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { appliquer, aSurveiller, BASELINE, estLongueur, lireRef, serialiser, type Mesure } from '../scripts/qualite.mjs';
import { fusionner } from '../scripts/qualite-fusion.mjs';
import { jouer } from './cliquet-ci.js';
import { cleanupTempDirs, gitRepo, lancer, PAR_MESURE_QUALITE_MS, qualiteCli, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const REPO = fileURLToPath(new URL('..', import.meta.url));
const RUN = 'v2/src/run/run.ts';
const LIGNE = `eslint|${RUN}|cadence/max-len`;
const FICHIER = `eslint|${RUN}|max-lines`;
const COMPLEXE = `eslint|${RUN}|complexity`;
const BASE: Mesure = { [LIGNE]: 1007, [`${LIGNE}|total`]: 1007, [FICHIER]: 1, [`${FICHIER}|total`]: 424, [COMPLEXE]: 1, [`${COMPLEXE}|total`]: 20 };
/** Le refus de L1266 : quatre colonnes de plus au-delà de 160. */
const L1266: Mesure = { ...BASE, [LIGNE]: 1011, [`${LIGNE}|total`]: 1011 };
const PLUS_LONG: Mesure = { ...BASE, [`${FICHIER}|total`]: 430 };

/** Un dossier avec sa base, sans git : la porte sans `--contre`, comme à la publication (prepublishOnly). */
function avecBase(base: Mesure = BASE) {
  const dir = tempDir();
  writeFileSync(join(dir, BASELINE), serialiser(base));
  return { dir, lire: () => JSON.parse(readFileSync(join(dir, BASELINE), 'utf8')) as Mesure };
}

/** Un dépôt dont main porte run.ts et sa base ; le lot part de là, sur la branche `branche`. */
function depot(branche = 'lot', base: Mesure = BASE, plan = 'lots: []\n') {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (message: string, fichiers: Record<string, string>) => {
    for (const [f, c] of Object.entries(fichiers)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), c); }
    git('add', '-A');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('checkout', '-qB', 'main');
  const depart = commit('depart', { [RUN]: 'run\n', 'knip.json': '{}\n', '.cadence/raf.yaml': plan, [BASELINE]: serialiser(base) });
  git('checkout', '-qb', branche);
  const juger = (mesure: Mesure, mode: 'verifier' | 'ecrire' | 'migrer' = 'verifier') => appliquer(dir, mode, mesure, lireRef(dir, 'main'));
  return { dir, git, commit, depart, juger, lire: () => JSON.parse(readFileSync(join(dir, BASELINE), 'utf8')) as Mesure };
}

describe('L1308 — ce qui est une longueur', () => {
  it('une ligne ou un fichier, compte et total ; pas une fonction, ni un autre outil, ni un fichier qui porte le nom de la règle', () => {
    for (const cle of [LIGNE, `${LIGNE}|total`, FICHIER, `${FICHIER}|total`]) expect(estLongueur(cle), cle).toBe(true);
    for (const cle of [
      'eslint|src/a.ts|max-lines-per-function|total', 'eslint|src/a.ts|complexity', 'eslint|max-lines|complexity|total', 'jscpd|src/a.ts|lignes',
      'jscpd|max-lines', 'knip|src/a.ts|max-lines', 'directive|src/a.ts|max-lines', 'eslint|src/a.ts|max-len',
      'eslint|x|max-lines|complexity', 'eslint|x|max-lines|complexity|total', 'eslint|max-lines', // un « | » dans le nom du fichier
    ]) expect(estLongueur(cle), cle).toBe(false);
  });

  it('le signal dit une ligne par fichier et par règle : le total quand il monte, le compte sinon, et rien sans hausse', () => {
    const h = (cle: string, avant: number, apres: number) => ({ cle, avant, apres });
    expect(aSurveiller([])).toBe('');
    expect(aSurveiller([h(COMPLEXE, 1, 2)])).toBe('');
    expect(aSurveiller([h(LIGNE, 1007, 1011), h(`${LIGNE}|total`, 1007, 1011)]).match(/→/g)).toHaveLength(1);
    expect(aSurveiller([h(FICHIER, 0, 1)])).toContain(`${FICHIER} : 0 → 1`);
  });
});

describe('L1308 — critère 1 : une hausse de longueur s\'affiche et sort en code 0', () => {
  it.each([
    ['la ligne de L1266', L1266, `${LIGNE}|total : 1007 → 1011`],
    ['une seule colonne', { ...BASE, [LIGNE]: 1008, [`${LIGNE}|total`]: 1008 }, `${LIGNE}|total : 1007 → 1008`],
    ['le fichier', PLUS_LONG, `${FICHIER}|total : 424 → 430`],
  ])('%s, contre main et sans départ', (_, mesure, dite) => {
    for (const r of [depot().juger(mesure as Mesure), appliquer(avecBase().dir, 'verifier', mesure as Mesure)]) {
      expect(r.code, r.texte).toBe(0);
      expect(r.texte).toContain('À surveiller : 1 hausse(s) de longueur');
      expect(r.texte).toContain(dite);
      expect(r.texte).not.toContain('rien n\'empire');
    }
  });

  it('une longueur égale ou en baisse ne signale rien', () => {
    for (const mesure of [BASE, { ...BASE, [LIGNE]: 1006, [`${LIGNE}|total`]: 1006 }]) {
      const r = depot().juger(mesure);
      expect(r.code).toBe(0);
      expect(r.texte).toContain('rien n\'empire');
      expect(r.texte).not.toContain('À surveiller');
    }
  });

  it('un fichier neuf trop long est signalé, à zéro au départ', () => {
    const d = depot();
    d.commit('feat(L1): neuf', { 'src/neuf.ts': 'neuf\n' });
    const r = d.juger({ ...BASE, 'eslint|src/neuf.ts|max-lines': 1, 'eslint|src/neuf.ts|max-lines|total': 450 });
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('eslint|src/neuf.ts|max-lines|total : 0 → 450');
  });

  it('une base relevée à la main sur une longueur ne cache pas la hausse : signalée contre celle de main, sans refus', () => {
    const d = depot();
    d.commit('feat(L1): base relevée', { [BASELINE]: serialiser(L1266) });
    const r = d.juger(L1266);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain(`${LIGNE}|total : 1007 → 1011`);
  });

  it('une clé de longueur d\'un fichier neuf, au-dessus de sa mesure, ne refuse pas ; la même en complexité refuse', () => {
    for (const [regle, code] of [['max-lines', 0], ['complexity', 1]] as const) {
      const d = depot();
      const neuve = (n: number) => ({ [`eslint|src/neuf.ts|${regle}|total`]: n });
      // main a perdu 424 et 20 sur run.ts : le total de la base ne monte pas, seule la clé du fichier neuf est au-dessus de sa mesure
      d.git('rm', '-q', RUN);
      d.commit('feat(L1): déplacé', { 'src/neuf.ts': 'run\n', [BASELINE]: serialiser(neuve(18)) });
      const r = d.juger(neuve(16));
      expect(r.code, r.texte).toBe(code);
      if (code) expect(r.texte).toContain('au-dessus de la mesure');
    }
  });
});

describe('L1308 — critère 2 : le reste refuse, un cas par sorte', () => {
  it.each([
    ['code mort (knip)', `knip|${RUN}|exports`, 0],
    ['doublon (jscpd)', `jscpd|${RUN}|lignes`, 0],
    ['complexité', `${COMPLEXE}|total`, 20],
    ['complexité cognitive', `eslint|${RUN}|sonarjs/cognitive-complexity|total`, 0],
    ['longueur d\'une fonction', `eslint|${RUN}|max-lines-per-function|total`, 0],
    ['directive', `directive|${RUN}|eslint-disable`, 0],
  ])('%s : refusé, seul comme avec une hausse de longueur', (_, cle, avant) => {
    for (const mesure of [BASE, L1266]) {
      for (const mode of ['verifier', 'ecrire'] as const) {
        const d = depot();
        const r = d.juger({ ...mesure, [cle]: avant + 1 }, mode);
        expect(r.code, r.texte).toBe(1);
        const [refus, signal = ''] = r.texte.split('À surveiller');
        expect(refus).toContain('1 mesure(s) empirent');
        expect(refus).toContain(`${cle} : ${avant} → ${avant + 1}`);
        expect(refus).not.toContain('max-len');
        expect(signal.includes(`${LIGNE}|total`)).toBe(mesure === L1266);
        expect(d.lire()).toEqual(BASE);
      }
    }
  });

  it('une base relevée à la main sur la complexité est refusée, une longueur relevée avec elle n\'est que signalée', () => {
    const d = depot();
    const relevee = { ...L1266, [`${COMPLEXE}|total`]: 25 };
    d.commit('feat(L1): base relevée', { [BASELINE]: serialiser(relevee) });
    const r = d.juger(relevee);
    expect(r.code).toBe(1);
    expect(r.texte.split('À surveiller')[0]).toContain(`${COMPLEXE}|total : 20 → 25`);
    expect(r.texte.split('À surveiller')[0]).not.toContain('max-len');
  });
});

describe('L1308 — relecture : le signal est dit quel que soit le verdict, et il dit vrai', () => {
  const NEUF = 'eslint|src/neuf.ts|max-lines';

  it('d1 — une longueur écrite d\'avance dans la base pour un fichier neuf encore court est signalée', () => {
    const d = depot();
    d.commit('feat(L1): neuf', { 'src/neuf.ts': 'court\n', [BASELINE]: serialiser({ ...BASE, [NEUF]: 1, [`${NEUF}|total`]: 5000 }) });
    const r = d.juger(BASE);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain(`${NEUF}|total : 0 → 5000 — écrit dans ${BASELINE}, la mesure est 0`);
    // figée par --ecrire, il n'en reste rien : ni clé, ni signal
    expect(d.juger(BASE, 'ecrire').texte).not.toContain('À surveiller');
    expect(d.lire()).toEqual(BASE);
  });

  it('d2 — un refus dit aussi la hausse de longueur : --migrer refusé, base relevée sur la complexité, configuration changée', () => {
    const mesure = { ...L1266, [`${COMPLEXE}|total`]: 25 };
    const migration = depot().juger(mesure, 'migrer');
    const relevee = depot();
    relevee.commit('feat(L1): base', { [BASELINE]: serialiser({ ...BASE, [`${COMPLEXE}|total`]: 25 }) });
    const config = depot();
    config.commit('feat(L1): seuil', { 'knip.json': '{"entry":[]}\n' });
    for (const [r, cause] of [[migration, 'la migration empire'], [relevee.juger(mesure), 'remonte par rapport à'], [config.juger(mesure), 'knip.json']] as const) {
      expect(r.code, r.texte).toBe(1);
      const [refus, signal] = r.texte.split('À surveiller');
      expect(refus).toContain(cause);
      expect(signal).toContain(`${LIGNE}|total : 1007 → 1011`);
    }
  });

  // le lot a figé 1000 → 600, puis déplacé le fichier en le rallongeant à 900 : sous le départ, mais au-dessus de sa base
  const lignes = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n');
  const long = (f: string, n: number): Mesure => ({ [`eslint|${f}|max-lines`]: 1, [`eslint|${f}|max-lines|total`]: n });

  it('d3 — --migrer ne remonte pas le total d\'une longueur sous celui du départ, et le signale', () => {
    const d = depot();
    d.git('checkout', '-q', 'main');
    d.commit('main', { 'src/a.ts': lignes(1000), [BASELINE]: serialiser(long('src/a.ts', 1000)) });
    d.git('checkout', '-qb', 'lot3');
    d.commit('feat(L1): allégé', { 'src/a.ts': lignes(600), [BASELINE]: serialiser(long('src/a.ts', 600)) });
    d.git('rm', '-q', 'src/a.ts');
    d.commit('feat(L1): déplacé', { 'src/b.ts': lignes(900) });
    const r = d.juger(long('src/b.ts', 900), 'migrer');
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('eslint|src/b.ts|max-lines|total : 0 → 900');
    expect(d.lire()).toEqual({});
  });

  it('d3 — un fichier déplacé tel quel garde sa clé quand un autre s\'allonge dans le même --migrer', () => {
    const d = depot();
    d.git('checkout', '-q', 'main');
    d.commit('main', { 'src/a.ts': lignes(600), 'src/c.ts': 'c\n', [BASELINE]: serialiser({ ...long('src/a.ts', 600), ...long('src/c.ts', 500) }) });
    d.git('checkout', '-qb', 'lot3');
    d.git('mv', 'src/a.ts', 'src/b.ts');
    d.commit('feat(L1): déplacé', { 'src/c.ts': 'c2\n' });
    const r = d.juger({ ...long('src/b.ts', 600), ...long('src/c.ts', 510) }, 'migrer');
    expect(r.code, r.texte).toBe(0);
    expect(d.lire()).toEqual({ ...long('src/b.ts', 600), ...long('src/c.ts', 500) });
    expect(r.texte).toContain('À surveiller : 1 hausse(s)');
    expect(r.texte).toContain('eslint|src/c.ts|max-lines|total : 500 → 510');
  });

  it('d4 — une valeur écrite dans la base au-dessus de la mesure est dite comme telle ; celle que le fichier mesure, sans note', () => {
    const d = depot();
    d.commit('feat(L1): base', { [BASELINE]: serialiser({ ...BASE, [`${FICHIER}|total`]: 900 }) });
    expect(d.juger(BASE).texte).toContain(`${FICHIER}|total : 424 → 900 — écrit dans ${BASELINE}, la mesure est 424`);
    expect(d.juger({ ...BASE, [`${FICHIER}|total`]: 900 }).texte).toMatch(/424 → 900$/);
    // au-dessus des deux : une seule ligne, du départ à la mesure
    expect(d.juger({ ...BASE, [`${FICHIER}|total`]: 950 }).texte).toMatch(/À surveiller : 1 .*\n.*424 → 950$/);
  });

  it('d5 — la complexité d\'un fichier nommé « x|max-lines » refuse', () => {
    expect(appliquer(avecBase().dir, 'verifier', { ...BASE, 'eslint|x|max-lines|complexity|total': 99 }).code).toBe(1);
  });
});

describe('L1308 — la base ne remonte pas d\'elle-même', () => {
  it('--ecrire garde l\'ancienne longueur, fige les autres gains, et la hausse reste signalée', () => {
    const { dir, lire } = avecBase();
    const mesure = { ...L1266, 'eslint|src/neuf.ts|max-lines|total': 450, [`${COMPLEXE}|total`]: 18 };
    const r = appliquer(dir, 'ecrire', mesure);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('À surveiller : 2 hausse(s)');
    expect(lire()).toEqual({ ...BASE, [`${COMPLEXE}|total`]: 18 });
    expect(appliquer(dir, 'verifier', mesure).texte).toContain(`${LIGNE}|total : 1007 → 1011`);
  });

  it('--migrer signale une longueur au-delà de son crédit sans l\'écrire, et refuse la même hausse en complexité', () => {
    const d = depot();
    d.commit('feat(L1): neuf', { 'src/neuf.ts': 'autre\n' });
    const long = { ...BASE, 'eslint|src/neuf.ts|max-lines|total': 450 };
    const r = d.juger(long, 'migrer');
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('eslint|src/neuf.ts|max-lines|total : 0 → 450');
    expect(d.lire()).toEqual(BASE);
    expect(d.juger({ ...long, 'eslint|src/neuf.ts|complexity|total': 16 }, 'migrer').code).toBe(1);
    expect(d.lire()).toEqual(BASE);
  });
});

describe('L1308 — critère 3 : la CI, la publication et les lots de config', () => {
  const PLAN = 'lots:\n  - id: L5\n    title: "lot L5"\n    status: doing\n    config: true\n';

  it('l\'étape de tests.yml sort en 0 sur la hausse de L1266, et en 1 sur la complexité', () => {
    const d = depot();
    d.commit('feat(L1266): run.ts', { [RUN]: 'run plus long\n' });
    const vert = jouer(d.dir, [d.depart], L1266);
    expect(vert.code, vert.sortie).toBe(0);
    expect(vert.sortie).toContain(`${LIGNE}|total : 1007 → 1011`);
    expect(jouer(d.dir, [d.depart], { ...L1266, [`${COMPLEXE}|total`]: 21 }).code).toBe(1);
  });

  it('un lot de config dont la base diffère de la mesure par une longueur passe ; par la complexité, non', () => {
    for (const [cle, code] of [[`${LIGNE}|total`, 0], [`${COMPLEXE}|total`, 1]] as const) {
      const d = depot('cadence/v1/cadence--L5', BASE, PLAN);
      const neuve: Mesure = { ...BASE, 'eslint|v2/src/run/run.ts|regle-neuve': 1 };
      d.commit('chore(L5): règle neuve', { 'knip.json': '{"entry":[]}\n', [BASELINE]: serialiser(neuve) });
      const r = d.juger({ ...neuve, [cle]: neuve[cle] + 1 });
      expect(r.code, r.texte).toBe(code);
    }
  });

  it('dans une plage poussée, une longueur montée par un lot de config n\'est pas mesurée à son sommet, et reste signalée', () => {
    const d = depot('main2', BASE, PLAN);
    d.commit('chore(L5): base', { 'knip.json': '{"entry":[]}\n', [BASELINE]: serialiser(L1266) });
    d.commit('feat(L2): du code', { 'src/b.ts': 'b\n' });
    // mesuresA vide : mesurer un commit échouerait (code 2)
    const r = jouer(d.dir, [d.depart], L1266);
    expect(r.code, r.sortie).toBe(0);
    expect(r.sortie).not.toContain('mesure au commit');
    expect(r.sortie).toContain(`${LIGNE}|total : 1007 → 1011`);
  });
});

describe('L1308 — qualite-fusion.mjs', () => {
  const CLI = join(REPO, 'scripts/qualite-fusion.mjs');

  it('une longueur que le lot a montée sur un fichier touché est dite, code 0, et la base reprend la valeur de main', async () => {
    const d = depot();
    d.commit('feat(L1266): run.ts', { [RUN]: 'run plus long\n', [BASELINE]: serialiser(L1266) });
    const r = await lancer(process.execPath, [CLI, '--contre', 'main'], { cwd: d.dir });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('À surveiller : 1 hausse(s)');
    expect(r.stdout.split('À surveiller')[1]).toContain(`${LIGNE}|total : 1007 → 1011`);
    expect(d.lire()).toEqual(BASE);
  });

  it('rien n\'est dit d\'un fichier que le lot ne touche pas, d\'un fichier neuf, ni d\'une complexité', () => {
    const cas: [string, Mesure][] = [
      ['src/autre.ts', L1266],
      ['src/neuf.ts', { ...BASE, 'eslint|src/neuf.ts|max-lines|total': 450 }],
      [RUN, { ...BASE, [`${COMPLEXE}|total`]: 25 }],
    ];
    for (const [fichier, base] of cas) {
      const d = depot();
      d.commit('feat(L1): lot', { [fichier]: 'x\n', [BASELINE]: serialiser(base) });
      const r = fusionner(d.dir, lireRef(d.dir, 'main'));
      expect(r.code).toBe(0);
      expect(r.texte, fichier).not.toContain('À surveiller');
    }
  });
});

describe('L1308 — parcours réel dans un dépôt jetable (vrais ESLint, knip, jscpd)', () => {
  // des instructions au premier niveau du fichier : il s'allonge sans qu'aucune fonction ne grossisse
  const source = (lignes: number, colonnes: number, fin = '') => {
    const reste = colonnes - 'x += 1;'.length;
    return `let x = 0;\n${Array.from({ length: lignes }, (_, i) => `x += ${i};`).join('\n')}\nx += 1${'+1'.repeat(Math.floor(reste / 2))};\nconsole.log(x);\n${fin}`;
  };

  it('ligne et fichier plus longs : code 0 à la porte et à la publication, puis --ecrire comme conseillé ; un export mort ajouté : code 1', { timeout: 5 * PAR_MESURE_QUALITE_MS }, async () => {
    const scripts = (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts.prepublishOnly).toContain('npm run qualite');
    const dir = gitRepo();
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
    mkdirSync(join(dir, 'src'));
    for (const f of ['eslint.config.mjs', 'knip.json']) cpSync(join(REPO, f), join(dir, f));
    writeFileSync(join(dir, '.jscpd.json'), readFileSync(join(REPO, '.jscpd.json'), 'utf8').replace(/"path": \[[^\]]*\]/, '"path": ["src"]'));
    symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'));
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n');
    // les scripts npm du paquet, sur les scripts de ce dépôt
    const qualite = Object.fromEntries(['qualite', 'qualite:cliquet'].map((s) => [s, scripts[s].replace('scripts/qualite.mjs', join(REPO, 'scripts/qualite.mjs'))]));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'p', type: 'module', scripts: qualite }));
    writeFileSync(join(dir, 'src/cli.ts'), source(410, 201));
    const init = await qualiteCli(dir, ['--init']);
    expect(init.status, init.stderr).toBe(0);
    git('checkout', '-qB', 'main');
    git('add', '-A');
    git('commit', '-qm', 'depart');
    git('checkout', '-qb', 'lot');

    writeFileSync(join(dir, 'src/cli.ts'), source(430, 221));
    const porte = await qualiteCli(dir, ['--contre', 'main']);
    expect(porte.status, porte.stderr).toBe(0);
    expect(porte.stdout).toContain('À surveiller : 2 hausse(s)');
    expect(porte.stdout).toContain('eslint|src/cli.ts|cadence/max-len|total : 41 → 61');
    expect(porte.stdout).toMatch(/eslint\|src\/cli\.ts\|max-lines\|total : 413 → 433/);

    const publication = await lancer('npm', ['run', 'qualite'], { cwd: dir });
    expect(publication.status, publication.stderr).toBe(0);
    expect(publication.stdout).toContain('À surveiller : 2 hausse(s)');

    const avant = readFileSync(join(dir, BASELINE), 'utf8');
    const cliquet = await lancer('npm', ['run', 'qualite:cliquet'], { cwd: dir });
    expect(cliquet.status, cliquet.stderr).toBe(0);
    expect(readFileSync(join(dir, BASELINE), 'utf8')).toBe(avant);

    writeFileSync(join(dir, 'src/mort.ts'), 'export const mort = 1;\n');
    const refus = await qualiteCli(dir, ['--contre', 'main']);
    rmSync(join(dir, 'src/mort.ts'));
    expect(refus.status).toBe(1);
    expect(refus.stderr.split('À surveiller')[0]).toContain('knip|src/mort.ts|files : 0 → 1');
  });
});
