import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { fusionner, fusionnerBases } from '../scripts/qualite-fusion.mjs';
import { appliquer, BASELINE, lireRef, serialiser, type Mesure } from '../scripts/qualite.mjs';
import { lireRegeneration } from '../scripts/regeneration.mjs';
import { cleanupTempDirs, gitRepo } from './helpers.js';

afterAll(cleanupTempDirs);

// L977 : le 30-11, L976 (387af715) et L975 ont été rendus par la porte « Qualité : mesure empire » après le rebase de cadence run : le lot avait figé
// src/perf/perf.ts à 756 (--ecrire, gain de main non figé) sans toucher le fichier, main y avait ajouté une ligne (757, sa base gardant 757), et git avait
// gardé la ligne du lot. Après la fusion (scripts/qualite-fusion.mjs), la porte est verte ; un vrai recul (au-dessus de la base de main) reste rouge.
const REPO = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(REPO, 'scripts/qualite-fusion.mjs');
const cle = (f: string) => `eslint|${f}|complexity|total`;
const carte = (m: Record<string, number>): Mesure => Object.fromEntries(Object.entries(m).map(([f, n]) => [cle(f), n]));
const lignes = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}${i}`).join('\n');

/** main : perf.ts (757 dans la base, 756 mesuré), lot.ts (100) et c.ts (50) ; une branche « lot » partie de là. */
function depot() {
  const dir = gitRepo();
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  const commit = (message: string, fichiers: Record<string, string>) => {
    for (const [f, c] of Object.entries(fichiers)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), c); }
    git('add', '-A');
    git('commit', '-qm', message);
  };
  // des clés d'autres fichiers séparent celles de c.ts et de lot.ts : git fusionne alors les deux bases sans conflit, comme pour L976
  const base = (m: Record<string, number>) => serialiser({ ...carte(m), ...ECART });
  const ecart = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`src/k${i}.ts`, 'k']));
  commit('depart', { ...ecart, 'src/perf/perf.ts': lignes(756, 'p'), 'src/lot.ts': lignes(100, 'l'), 'src/c.ts': lignes(50, 'c'), [BASELINE]: base({ 'src/perf/perf.ts': 757, 'src/lot.ts': 100, 'src/c.ts': 50 }) });
  git('checkout', '-qb', 'lot');
  return { dir, git, commit, base, lire: () => JSON.parse(readFileSync(join(dir, BASELINE), 'utf8')) as Mesure };
}

/** Le vécu : le lot baisse lot.ts (90) et fige perf.ts à 756 sans y toucher ; main ajoute une ligne à perf.ts (757) et baisse c.ts (40) ; rebase. */
function vecu() {
  const d = depot();
  d.commit('feat(L1): lot.ts allégé, gain figé', { 'src/lot.ts': lignes(90, 'l'), [BASELINE]: d.base({ 'src/perf/perf.ts': 756, 'src/lot.ts': 90, 'src/c.ts': 50 }) });
  d.git('checkout', '-q', 'main');
  d.commit('fix(L2): une ligne de plus dans perf.ts, c.ts allégé', { 'src/perf/perf.ts': lignes(757, 'p'), 'src/c.ts': lignes(40, 'c'), [BASELINE]: d.base({ 'src/perf/perf.ts': 757, 'src/lot.ts': 100, 'src/c.ts': 40 }) });
  d.git('checkout', '-q', 'lot');
  d.git('rebase', '-q', 'main');
  return d;
}
const ECART = carte(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`src/k${i}.ts`, 1])));
const porte = (dir: string, mesure: Record<string, number>) => appliquer(dir, 'verifier', { ...carte(mesure), ...ECART }, lireRef(dir, 'main'));

describe('L977 — qualite-baseline.json fusionnée clé par clé après le rebase sur main', () => {
  it('sans fusion, le rebase garde le gain figé par le lot sur perf.ts (756) et la porte est rouge : le vécu de L976 et L975', () => {
    const { dir, lire } = vecu();
    expect(lire()[cle('src/perf/perf.ts')]).toBe(756);
    const r = porte(dir, { 'src/perf/perf.ts': 757, 'src/lot.ts': 90, 'src/c.ts': 40 });
    expect(r.code).toBe(1);
    expect(r.texte).toContain(`${cle('src/perf/perf.ts')} : 756 → 757`);
  });

  it('deux valeurs figées différentes (lot 756, main 757) : la fusion reprend celle de main pour le fichier non touché, garde la baisse du lot, porte verte', () => {
    const { dir, lire } = vecu();
    const f = fusionner(dir, lireRef(dir, 'main'));
    expect(f.code).toBe(0);
    expect(f.texte).toContain(`${cle('src/perf/perf.ts')} : 756 → 757`);
    expect(lire()).toEqual({ ...carte({ 'src/c.ts': 40, 'src/lot.ts': 90, 'src/perf/perf.ts': 757 }), ...ECART });
    const v = porte(dir, { 'src/perf/perf.ts': 757, 'src/lot.ts': 90, 'src/c.ts': 40 });
    expect(v.code, v.texte).toBe(0);
  });

  it('un vrai recul reste rouge après la fusion : fichier non touché au-dessus de main, fichier du lot au-dessus de ce qu’il a figé', () => {
    const { dir } = vecu();
    fusionner(dir, lireRef(dir, 'main'));
    const perf = porte(dir, { 'src/perf/perf.ts': 758, 'src/lot.ts': 90, 'src/c.ts': 40 });
    expect(perf.code).toBe(1);
    expect(perf.texte).toContain(`${cle('src/perf/perf.ts')} : 757 → 758`);
    const lot = porte(dir, { 'src/perf/perf.ts': 757, 'src/lot.ts': 95, 'src/c.ts': 40 });
    expect(lot.code).toBe(1);
    expect(lot.texte).toContain(`${cle('src/lot.ts')} : 90 → 95`);
  });

  it('la commande déclarée (node scripts/qualite-fusion.mjs --contre main) réécrit la base, puis ne change plus rien (idempotente)', () => {
    const { dir, lire } = vecu();
    const lancer = () => spawnSync(process.execPath, [SCRIPT, '--contre', 'main'], { cwd: dir, encoding: 'utf8' });
    const r = lancer();
    expect(r.status, r.stderr).toBe(0);
    expect(lire()[cle('src/perf/perf.ts')]).toBe(757);
    const texte = readFileSync(join(dir, BASELINE), 'utf8');
    expect(lancer().stdout).toContain('0 clé(s) reprise(s)');
    expect(readFileSync(join(dir, BASELINE), 'utf8')).toBe(texte);
  });

  it('un fichier touché des deux côtés garde la plus basse des deux valeurs ; une clé de fichier neuf reste celle du lot ; une clé à 0 est retirée', () => {
    const touche = (c: string) => ['src/a.ts', 'src/neuf.ts', 'src/b.ts'].includes(c);
    const lot = carte({ 'src/a.ts': 80, 'src/neuf.ts': 30, 'src/x.ts': 5 });
    const main = carte({ 'src/a.ts': 70, 'src/b.ts': 12, 'src/x.ts': 9 });
    expect(fusionnerBases(lot, main, touche)).toEqual(carte({ 'src/a.ts': 70, 'src/neuf.ts': 30, 'src/x.ts': 9 }));
  });

  it('un lot de config garde sa base (la mesure exacte de son sommet, L824)', () => {
    const d = depot();
    mkdirSync(join(d.dir, '.cadence'));
    writeFileSync(join(d.dir, '.cadence/raf.yaml'), 'lots:\n  - id: L9\n    title: "config"\n    status: doing\n    config: true\n');
    d.git('add', '-A'); d.git('commit', '-qm', 'plan');
    d.git('checkout', '-q', 'main'); d.git('merge', '-q', '--ff-only', 'lot'); d.git('checkout', '-q', 'lot');
    d.commit('feat(L9): règle plus stricte', { [BASELINE]: d.base({ 'src/perf/perf.ts': 900, 'src/lot.ts': 100, 'src/c.ts': 50 }) });
    const f = fusionner(d.dir, lireRef(d.dir, 'main'));
    expect(f.texte).toContain('lot de config L9');
    expect(d.lire()[cle('src/perf/perf.ts')]).toBe(900);
  });

  it('sans --contre, la fusion refuse (code 2)', () => {
    expect(fusionner(REPO, null).code).toBe(2);
  });

  it('cadence.yaml déclare la fusion sous run.regenerate : cadence run la joue avant chaque porte, donc après chaque rebase', () => {
    const run = (parse(readFileSync(join(REPO, 'cadence.yaml'), 'utf8')) as { run?: unknown }).run;
    expect(lireRegeneration(run, 'cadence.yaml')).toContainEqual({ command: 'node scripts/qualite-fusion.mjs --contre main', dir: '.' });
  });
});
