// L1330 : les suites de la revue de L1308 (31-12). D1 : neuf hausses de longueur écrites après la cause la sortaient des 10 dernières lignes que montre
// verify --gate ; D2 : lignesARelire ne gardait pas le signal d'une porte verte ; Codex D1 : la fusion ne disait rien d'une ligne allongée sans toucher la
// base (« [ 357, 368 ] … 0 clé(s) reprise(s) »). Les clés et valeurs de BASE sont celles de qualite-baseline.json au départ du lot (399e6c672d4, 31-12).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { lignesARelire } from '../scripts/analyse.mjs';
import { causeDuRun, enBref } from '../scripts/cause-du-run.mjs';
import { appliquer, aSurveiller, BASELINE, lireRef, serialiser, type Mesure } from '../scripts/qualite.mjs';
import { direSortie } from '../src/verify/verify-gate-detail.js';
import { separer } from './cliquet-ci.js';
import { cleanupTempDirs, gitRepo, lancer, PAR_MESURE_QUALITE_MS, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const REPO = fileURLToPath(new URL('..', import.meta.url));
const max = (f: string, regle = 'cadence/max-len') => `eslint|${f}|${regle}|total`;
const LONGUEURS: Mesure = {
  [max('plugins/cadence-hud/hooks/banc.ts')]: 336, [max('plugins/cadence-hud/hooks/cadence-pane.tsx')]: 76, [max('plugins/cadence-hud/hooks/cadence.ts')]: 181,
  [max('plugins/cadence-hud/hooks/collect.ts')]: 105, [max('plugins/cadence-hud/hooks/cycle.ts')]: 104, [max('plugins/cadence-hud/hooks/decisions.ts')]: 10,
  [max('scripts/analyse.mjs')]: 131, [max('scripts/qualite.mjs')]: 358, [max('v2/src/run/run.ts')]: 1007,
};
const COMPLEXE = max('v2/src/run/run.ts', 'complexity');
const BASE: Mesure = { ...LONGUEURS, [COMPLEXE]: 90 };
const CAUSE = `${COMPLEXE} : 90 → 91`;
/** La mesure de BASE avec `n` hausses de longueur (une colonne chacune), et la complexité de run.ts en hausse si `refusee`. */
const mesure = (n: number, refusee: boolean): Mesure => ({
  ...BASE, ...Object.fromEntries(Object.entries(LONGUEURS).slice(0, n).map(([c, v]) => [c, v + 1])), [COMPLEXE]: refusee ? 91 : 90,
});
function juger(m: Mesure, mode: 'verifier' | 'ecrire' = 'verifier') {
  const dir = tempDir();
  writeFileSync(join(dir, BASELINE), serialiser(BASE));
  return appliquer(dir, mode, m);
}

describe('L1330 — D1 : la cause d\'un refus reste la dernière chose dite, le signal des longueurs passe devant', () => {
  it.each([0, 1, 8, 9])('%i hausse(s) de longueur : verify --gate, la cause du run et son résumé donnent la complexité', (n) => {
    for (const mode of ['verifier', 'ecrire'] as const) {
      const r = juger(mesure(n, true), mode);
      expect(r.code).toBe(1);
      const montrees: string[] = [];
      direSortie((l) => montrees.push(l), { code: 1, output: `${r.texte}\n` } as Parameters<typeof direSortie>[1], 0, () => 'détail');
      expect(montrees.join('\n')).toContain(CAUSE);
      expect(montrees.join('\n')).toContain('1 mesure(s) empirent');
      const porte = `$ node scripts/qualite.mjs --contre main\n${r.texte}`;
      expect(causeDuRun({ etat: 'porte-rouge', detail: porte } as Parameters<typeof causeDuRun>[0])).toContain(CAUSE);
      expect(enBref(porte)).toContain(CAUSE);
      const [refus, signal] = separer(r.texte);
      expect(refus).not.toContain('max-len');
      expect(signal.split('\n').filter((l) => l.startsWith('  '))).toHaveLength(n);
      expect(r.texte).not.toMatch(/^\n|\n\n/);
    }
  });

  it('une porte verte garde l\'ordre d\'avant : le verdict, puis le signal', () => {
    const r = juger(mesure(9, false));
    expect(r.code).toBe(0);
    expect(r.texte).toMatch(/^Qualité : aucune hausse ne refuse[^\n]*\nÀ surveiller : 9 hausse/);
  });
});

describe('L1330 — D2 : une hausse de longueur passée par une porte verte se relit', () => {
  it('une ligne par hausse, qui nomme le fichier et les deux chiffres ; rien sans hausse', () => {
    expect(lignesARelire(`${juger(mesure(2, false)).texte}\n`)).toEqual([
      `À surveiller : ${max('plugins/cadence-hud/hooks/banc.ts')} : 336 → 337`,
      `À surveiller : ${max('plugins/cadence-hud/hooks/cadence-pane.tsx')} : 76 → 77`,
    ]);
    expect(lignesARelire(juger(BASE).texte)).toEqual([]);
  });

  it('les lignes indentées qui suivent la liste, ou un « À surveiller » d\'un autre outil, ne sont pas prises ; les lignes de l\'analyse restent', () => {
    const signal = aSurveiller([{ cle: max('scripts/qualite.mjs'), avant: 357, apres: 368 }]);
    const sortie = `analyse : config changée : x${signal}\n  autre : 1 → 2\nÀ surveiller : le disque\n  eslint : 0 → 1\n  À surveiller : 1 hausse(s)`;
    expect(lignesARelire(sortie)).toEqual(['analyse : config changée : x', `À surveiller : ${max('scripts/qualite.mjs')} : 357 → 368`]);
  });
});

// Relecture du 31-12 (défaut 2) : la base ne suit pas une longueur qui monte, la porte de chaque lot suivant la redit ; elle ne va au journal que du lot qui touche le fichier.
describe('L1330 — le journal ne reprend que les hausses du lot', () => {
  const T = 'scripts/analyse.mjs', AUTRE = 'scripts/qualite.mjs';
  const DEPART: Mesure = { [max(T)]: 131, [max(AUTRE)]: 358 };
  function lot(fichiers: Record<string, string>) {
    const dir = gitRepo();
    const commit = (sujet: string, f: Record<string, string>) => {
      for (const [n, c] of Object.entries(f)) { mkdirSync(dirname(join(dir, n)), { recursive: true }); writeFileSync(join(dir, n), c); }
      execFileSync('git', ['add', '-A'], { cwd: dir }); execFileSync('git', ['commit', '-qm', sujet], { cwd: dir });
    };
    commit('depart', { [T]: '// 1\n', [AUTRE]: '// 1\n', [BASELINE]: serialiser(DEPART) });
    execFileSync('git', ['checkout', '-qB', 'main'], { cwd: dir }); execFileSync('git', ['checkout', '-qb', 'lot'], { cwd: dir });
    commit('feat(L1): lot', fichiers);
    const r = appliquer(dir, 'verifier', { [max(T)]: 132, [max(AUTRE)]: 368 }, lireRef(dir, 'main'));
    return { r, dit: lignesARelire(r.texte) };
  }

  it('le fichier touché est repris ; l\'autre reste signalé par la porte, avec sa raison', () => {
    const { r, dit } = lot({ [T]: '// 2\n' });
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('À surveiller : 2 hausse(s)');
    expect(r.texte).toContain(`${max(AUTRE)} : 358 → 368 — fichier que ce lot ne touche pas`);
    expect(dit).toEqual([`À surveiller : ${max(T)} : 131 → 132`]);
    expect(lot({ 'README.md': 'doc\n' }).dit).toEqual([]);
  });

  it('une base que le lot a relevée sans toucher le fichier est son fait : reprise', () => {
    const { r, dit } = lot({ [T]: '// 2\n', [BASELINE]: serialiser({ ...DEPART, [max(AUTRE)]: 360 }) });
    expect(r.texte).not.toContain('ne touche pas');
    expect(dit).toContain(`À surveiller : ${max(AUTRE)} : 358 → 368`);
  });
});

describe('L1330 — Codex D1 : la fusion dit la hausse réelle, même sans toucher la base', () => {
  const F = 'scripts/qualite.mjs';
  /** Un fichier dont une ligne tient `n` colonnes de code au-delà de 160. */
  const long = (n: number) => `let x = 0;\n${'x'.padEnd(159 + n - 4, ' ')}+= 1;\nconsole.log(x);\n`;
  function depot(outils = true) {
    const dir = gitRepo();
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
    const commit = (sujet: string, fichiers: Record<string, string>) => {
      for (const [f, c] of Object.entries(fichiers)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), c); }
      git('add', '-A'); git('commit', '-qm', sujet);
    };
    cpSync(join(REPO, 'eslint.config.mjs'), join(dir, 'eslint.config.mjs'));
    if (outils) symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'));
    const base = { [`eslint|${F}|cadence/max-len`]: 357, [max(F)]: 357 };
    commit('depart', { '.gitignore': 'node_modules\n', 'package.json': '{"type":"module"}\n', [F]: long(357), 'scripts/autre.mjs': long(3), [BASELINE]: serialiser(base) });
    git('checkout', '-qB', 'main'); git('checkout', '-qb', 'lot');
    const fusion = () => lancer(process.execPath, [join(REPO, 'scripts/qualite-fusion.mjs'), '--contre', 'main'], { cwd: dir });
    return { dir, git, commit, fusion, base: () => readFileSync(join(dir, BASELINE), 'utf8'), depart: serialiser(base) };
  }

  it('357 → 368 colonnes sans toucher la base (les chiffres de la revue) : dit, code 0, base inchangée', { timeout: PAR_MESURE_QUALITE_MS }, async () => {
    const d = depot();
    d.commit('feat(L1): ligne allongée', { [F]: long(368), 'README.md': 'doc\n' });
    const r = await d.fusion();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('0 clé(s) reprise(s)');
    expect(r.stdout).toContain(`À surveiller : 1 hausse(s) de longueur`);
    expect(r.stdout).toContain(`  ${max(F)} : 357 → 368\n`);
    expect(d.base()).toBe(d.depart);
  });

  it('base relevée à 400 par le lot pour une mesure de 368 : la hausse dite est la mesure, la valeur écrite est reprise', { timeout: PAR_MESURE_QUALITE_MS }, async () => {
    const d = depot();
    d.commit('feat(L1): base relevée', { [F]: long(368), [BASELINE]: serialiser({ [`eslint|${F}|cadence/max-len`]: 400, [max(F)]: 400 }) });
    const r = await d.fusion();
    expect(r.status, r.stderr).toBe(0);
    expect(separer(r.stdout)[0]).toContain(`  ${max(F)} : 400 → 357`);
    expect(separer(r.stdout)[1]).toBe(`À surveiller : 1 hausse(s) de longueur (ligne ou fichier), signalée(s) sans refuser :\n  ${max(F)} : 357 → 368\n`);
    expect(d.base()).toBe(d.depart);
  });

  it('rien n\'est dit d\'une longueur égale, d\'un fichier neuf, supprimé, non touché, ni d\'un lot sans fichier de code', { timeout: 4 * PAR_MESURE_QUALITE_MS }, async () => {
    const lots: (Record<string, string> | null)[] = [{ [F]: `${long(357)}// plus\n` }, { 'scripts/neuf.mjs': long(9) }, { 'README.md': 'doc\n' }, null];
    for (const fichiers of lots) {
      const d = depot();
      if (fichiers) d.commit('feat(L1): lot', fichiers);
      else { rmSync(join(d.dir, F)); d.git('commit', '-qam', 'feat(L1): retiré'); }
      const r = await d.fusion();
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout, JSON.stringify(fichiers)?.slice(0, 60)).not.toMatch(/À surveiller|non mesurées/);
    }
  });

  // relecture du 31-12 (défauts 3 et 4) : la fusion se taisait sur un fichier illisible, et promettait un rejeu qu'elle ne fait pas pour un ESLint tué
  it('un fichier touché qu\'ESLint ne peut pas lire : dit, avec le fichier et la cause, code 0', { timeout: PAR_MESURE_QUALITE_MS }, async () => {
    const d = depot();
    d.commit('feat(L1): cassé', { [F]: `${long(368)}const (\n` });
    const r = await d.fusion();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/\nLongueurs non mesurées ici, la porte les mesure : ESLint ne peut pas lire scripts\/qualite\.mjs \(Parsing error: /);
  });

  it('ESLint tué par un signal : le signal est nommé, aucun rejeu n\'est promis (la fusion sort en 0)', async () => {
    const d = depot(false);
    mkdirSync(join(d.dir, 'node_modules/eslint/bin'), { recursive: true });
    writeFileSync(join(d.dir, 'node_modules/eslint/bin/eslint.js'), 'process.kill(process.pid, "SIGSEGV");\n');
    d.commit('feat(L1): ligne allongée', { [F]: long(368) });
    const r = await d.fusion();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('\nLongueurs non mesurées ici, la porte les mesure : ESLint tué par un signal (code 139, SIGSEGV)\n');
    expect(r.stdout).not.toContain('rejoue');
  });

  it('ESLint absent : la fusion est faite et dit que les longueurs ne sont pas mesurées, avec la cause', async () => {
    const d = depot(false);
    d.commit('feat(L1): ligne allongée', { [F]: long(368) });
    const r = await d.fusion();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/fusionnée avec main .*\nLongueurs non mesurées ici, la porte les mesure : eslint est absent de node_modules/);
    expect(r.stdout).not.toContain('À surveiller');
    expect(existsSync(join(d.dir, 'node_modules'))).toBe(false);
  });
});
