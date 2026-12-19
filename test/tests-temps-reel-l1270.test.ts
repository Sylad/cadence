import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONSEIL, EXCEPTIONS, jugementsTempsReel, releve } from '../scripts/tests-temps-reel.mjs';
import { tempDir } from './helpers.js';

// L1270 (D-113) : la garde qui refuse un nouveau test jugeant un temps réel ou une part de processeur (scripts/tests-temps-reel.mjs).
const racine = join(import.meta.dirname, '..');
const lignes = (source: string) => jugementsTempsReel(source).map((j) => j.ligne);

describe('L1270 — garde des tests au temps réel', () => {
  it('le dépôt : aucun jugement de temps réel au-delà des exceptions, aucune exception plus large que son compte', () => {
    const r = releve(racine);
    expect(r.refus, CONSEIL).toEqual([]);
    expect(r.aBaisser).toEqual([]);
    expect(Object.keys(EXCEPTIONS)).not.toContain('test/salle-rayures-l1210.test.ts');
    expect(Object.keys(EXCEPTIONS)).not.toContain('v2/test/sauvegarde-run-l1227.test.ts');
    // la médiane des lectures (200 ms) ; la part de processeur n'y est plus
    expect(EXCEPTIONS['test/salle-moteur-l1126.test.ts']).toEqual(['expect(durees[2], `lectures : ${durees.map((x) => x.toFixed(1)).join(\', \')} ms`).toBeLessThan(200)']);
  });

  // Les jugements que la CI de main a vus rouges, recopiés de leurs fichiers au commit 1bce9f5186 (avant L1270).
  it('les trois mesures rouges de la CI sont refusées, telles qu’elles étaient écrites', () => {
    // test/salle-rayures-l1210.test.ts:30-31 et 57 (gh run 50484571859 : « expected 93.59999999999991 to be less than 60 »)
    const rayures = `const ECART = \`(() => { const a = document.querySelector('#chaine .st.on .pb>span').getAnimations()[0], t = a.effect.getComputedTiming();
  const d = ((t.progress * 1500 - document.timeline.currentTime % 1500) % 1500 + 1500) % 1500; return Math.min(d, 1500 - d); })()\`;
it('x', async () => {
    expect(await n.eval<number>(ECART)).toBeLessThan(60);
});`;
    expect(lignes(rayures)).toEqual([4]);
    // test/salle-moteur-l1126.test.ts:362-371 (gh run 50111500176 : « expected 0.021582286519703845 to be less than 0.02 »)
    const moteur = `const fenetres: { ms: number; part: number }[] = [];
for (let i = 0; i < 3 && (fenetres.at(-1)?.part ?? 1) >= 0.02; i++) {
  const avant = process.cpuUsage(), t0 = performance.now();
  await attendre(10_000);
  const cpu = process.cpuUsage(avant), ms = (cpu.user + cpu.system) / 1000;
  fenetres.push({ ms, part: ms / (performance.now() - t0) });
}
expect(Math.min(...fenetres.map((f) => f.part)), dit).toBeLessThan(0.02);`;
    expect(lignes(moteur)).toEqual([8]);
    // v2/test/sauvegarde-run-l1227.test.ts:186-191 et 211-216 (le minuteur de 2 s ; gh run 50484571859)
    const sauvegarde = `function lancer(repo: string) {
    const debut = Date.now();
    const p = spawnSync(process.execPath, [], { cwd: repo, encoding: 'utf8', timeout: 50_000 });
    return { r: JSON.parse(p.stdout || '{}'), journal: p.stderr, duree: Date.now() - debut };
}
it('x', () => {
    const { r, journal, duree } = lancer(repo);
    expect(r.code).toBe(0);
    expect(duree).toBeLessThan(3500);
    expect(journal.indexOf('a')).toBeLessThan(journal.indexOf('b'));
});`;
    expect(lignes(sauvegarde)).toEqual([9]);
  });

  it('les autres formes d’une durée jugée : différence directe, deux instants nommés, hrtime, comparaison dans expect, .not, seuil teinté, texte de page', () => {
    expect(lignes('expect(performance.now() - t0).toBeLessThan(200);\nconst t0 = performance.now();')).toEqual([1]);
    expect(lignes('const a = Date.now(); const b = Date.now();\nexpect(b - a).toBeGreaterThanOrEqual(400);')).toEqual([2]);
    expect(lignes('const [s, ns] = process.hrtime(debut);\nexpect(s * 1e3 + ns / 1e6).toBeLessThan(50);')).toEqual([2]);
    expect(lignes('const t0 = performance.now();\nexpect(performance.now() - t0 < 200).toBe(true);')).toEqual([2]);
    expect(lignes('const t0 = performance.now();\nexpect(performance.now() - t0).not.toBeGreaterThan(200);')).toEqual([2]);
    expect(lignes('const t0 = performance.now(), ecoule = performance.now() - t0;\nexpect(1000).toBeGreaterThan(ecoule);')).toEqual([2]);
    expect(lignes('expect(await n.eval<number>(`performance.now()`)).toBeLessThan(3_000);')).toEqual([1]);
    expect(lignes("expect(await page.evaluate('document.timeline.currentTime')).toBeCloseTo(0, 0);")).toEqual([1]);
    expect(lignes('const u = process.cpuUsage(a);\nconst duree = u.user;\nexpect(duree / 1000).toBeLessThan(5);')).toEqual([3]);
  });

  it('ce qui n’est pas une durée : un instant seul, deux instants comparés, une horloge simulée, une attente bornée dans une page, une propriété voisine', () => {
    expect(lignes('const avant = (min: number) => new Date(Date.now() - min * 60_000).toISOString();\nexpect(avant(3).length).toBeGreaterThan(10);')).toEqual([]);
    expect(lignes('const lance = Date.parse(etat.debut);\nexpect(lance).toBeLessThanOrEqual(Date.now());')).toEqual([]);
    expect(lignes('vi.useFakeTimers();\nconst t0 = Date.now(); vi.advanceTimersByTime(500);\nexpect(Date.now() - t0).toBeGreaterThanOrEqual(500);')).toEqual([]);
    // la même chose sans horloge simulée : refusée
    expect(lignes('const t0 = Date.now(); await attendre(500);\nexpect(Date.now() - t0).toBeGreaterThanOrEqual(500);')).toEqual([2]);
    // test/salle-mouvement-l1126.test.ts:52 : une attente bornée jouée dans la page ; ce qu'elle rend n'est pas une durée
    const attente = "const attendreQue = (cond: string) => `new Promise((ok, ko) => { const t0 = performance.now(); (function f() { if (${cond}) ok(true); else if (performance.now() - t0 > 5000) ko(new Error('x')); else requestAnimationFrame(f); })(); })`;\n"
      + "it('x', async () => { await n.eval(attendreQue('a')); const p10 = await n.eval('pos()'); expect(p10.x).toBeGreaterThan(20); });";
    expect(lignes(attente)).toEqual([]);
    expect(lignes('function f() { const d = Date.now(); return { duree: Date.now() - d, cout: 1 }; }\nconst { cout } = f();\nexpect(cout).toBeGreaterThan(0);')).toEqual([]);
    expect(lignes('const x = { duree: 3 };\nexpect(x.duree).toBeLessThan(5);')).toEqual([]);
  });

  it('le cliquet : un jugement hors de la liste de son fichier est refusé, même à la place d un ancien ; un texte qui n est plus jugé est à retirer', () => {
    const d = tempDir();
    mkdirSync(join(d, 'test'), { recursive: true });
    mkdirSync(join(d, 'v2', 'test'), { recursive: true });
    const ancien = 'expect(performance.now() - t0).toBeLessThan(200)';
    writeFileSync(join(d, 'test', 'neuf.test.ts'), "it('x', () => { const t0 = performance.now(); calcul(); expect(performance.now() - t0).toBeLessThan(50); });\n");
    // relu L1270 : la médiane de salle-moteur retirée, la part de processeur d'avant remise à sa place, même compte
    writeFileSync(join(d, 'v2', 'test', 'ancien.test.ts'), "const a = process.cpuUsage(); const t0 = performance.now();\nexpect(process.cpuUsage(a).user / (performance.now() - t0)).toBeLessThan(0.02);\n");
    // une aide partagée est lue comme un test
    writeFileSync(join(d, 'test', 'commun.ts'), 'export const vite = (t0: number) => { expect(performance.now() - t0).toBeLessThan(50); };\n');
    const r = releve(d, { 'v2/test/ancien.test.ts': [ancien], 'test/parti.test.ts': ['expect(d).toBeLessThan(5)'] });
    expect(r.refus).toHaveLength(3);
    expect(r.refus[0]).toBe(`test/commun.ts : 1 jugement(s) de temps réel hors exception — ${CONSEIL}\n  test/commun.ts:1 expect(performance.now() - t0).toBeLessThan(50)`);
    expect(r.refus[1]).toMatch(/^test\/neuf\.test\.ts : 1 jugement\(s\) de temps réel hors exception — horloge injectée/);
    expect(r.refus[2]).toContain('v2/test/ancien.test.ts:2 expect(process.cpuUsage(a).user / (performance.now() - t0)).toBeLessThan(0.02)');
    expect(r.aBaisser).toEqual([
      `v2/test/ancien.test.ts : plus jugé, à retirer de l'exception dans scripts/tests-temps-reel.mjs : ${ancien}`,
      "test/parti.test.ts : fichier absent, à retirer de l'exception dans scripts/tests-temps-reel.mjs : expect(d).toBeLessThan(5)",
    ]);
    const permis = {
      'test/commun.ts': ['expect(performance.now() - t0).toBeLessThan(50)'],
      'test/neuf.test.ts': ['expect(performance.now() - t0).toBeLessThan(50)'],
      'v2/test/ancien.test.ts': ['expect(process.cpuUsage(a).user / (performance.now() - t0)).toBeLessThan(0.02)'],
    };
    expect(releve(d, permis)).toEqual({ comptes: permis, refus: [], aBaisser: [] });
  });

  it('une horloge simulée n excuse Date que si elle la remplace, dans le même it ou describe', () => {
    const juge = "const t0 = Date.now(); await attendre(500); expect(Date.now() - t0).toBeLessThan(600);";
    // salle-moteur-l1126 depuis L1270 : seuls setInterval et clearInterval sont simulés, Date reste réelle
    expect(lignes(`vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });\n${juge}`)).toEqual([2]);
    expect(lignes(`vi.useFakeTimers({ toFake: ['setInterval', 'Date'] });\n${juge}`)).toEqual([]);
    expect(lignes(`vi.useFakeTimers({ shouldAdvanceTime: true });\n${juge}`)).toEqual([]);
    expect(lignes(`it('a', () => { vi.useFakeTimers(); vi.useRealTimers(); });\nit('b', async () => { ${juge} });`)).toEqual([2]);
    expect(lignes(`describe('d', () => {\n  beforeEach(() => { vi.useFakeTimers(); });\n  it('b', async () => { ${juge} });\n});`)).toEqual([]);
    expect(lignes(`describe('d', () => { beforeEach(() => vi.setSystemTime(0)); });\ndescribe('e', () => { it('b', async () => { ${juge} }); });`)).toEqual([2]);
  });

  it('les tournures relevées à la relecture : Date construite, globalThis, expect.soft, assert, imports, propriétés, déstructuration', () => {
    expect(lignes('const t0 = new Date().getTime(); await x();\nexpect(new Date().getTime() - t0).toBeLessThan(50);')).toEqual([2]);
    expect(lignes('const t0 = +new Date(); await x();\nexpect(+new Date() - t0).toBeLessThan(50);')).toEqual([2]);
    expect(lignes('const t0 = performance.now();\nexpect.soft(performance.now() - t0).toBeLessThan(50);')).toEqual([2]);
    expect(lignes('const t0 = performance.now();\nassert.ok(performance.now() - t0 < 50);\nassert(performance.now() - t0 < 50);')).toEqual([2, 3]);
    expect(lignes('const t0 = performance.now();\nassert.isBelow(performance.now() - t0, 50);')).toEqual([2]);
    expect(lignes('const t0 = globalThis.performance.now();\nexpect(globalThis.performance.now() - t0).toBeLessThan(50);')).toEqual([2]);
    expect(lignes("import { hrtime } from 'node:process';\nconst t = hrtime.bigint();\nexpect(Number(t) / 1e6).toBeLessThan(50);")).toEqual([3]);
    expect(lignes("import { cpuUsage as cpu } from 'process';\nexpect(cpu().user).toBeLessThan(50);")).toEqual([2]);
    expect(lignes('const m = { t0: performance.now() };\nexpect(performance.now() - m.t0).toBeLessThan(50);')).toEqual([2]);
    expect(lignes('const { cpuUsage } = process;\nexpect(cpuUsage().user).toBeLessThan(50);')).toEqual([2]);
    // ni un instant noté dans un objet puis comparé à un autre instant, ni une propriété homonyme d'un autre objet
    expect(lignes('const m = { t0: performance.now() };\nexpect(m.t0).toBeLessThanOrEqual(performance.now());')).toEqual([]);
  });

  it('un texte qui cite performance.now() sans être joué dans une page n est pas une durée', () => {
    expect(lignes("expect(src.indexOf('Date.now()')).toBeGreaterThan(-1);")).toEqual([]);
    expect(lignes("expect(src.split('performance.now(').length).toBeLessThan(3);")).toEqual([]);
    expect(lignes("const motif = 'Date.now()';\nexpect(src.split(motif).length).toBeLessThan(3);")).toEqual([]);
    // joué dans une page : par eval, par une variable passée à eval, par l'expression de Runtime.evaluate
    expect(lignes("const T = 'performance.now()';\nexpect(await n.eval<number>(T)).toBeLessThan(3_000);")).toEqual([2]);
    expect(lignes("const r = await cdp('Runtime.evaluate', { expression: 'performance.now()' });\nexpect(r.value).toBeLessThan(3_000);")).toEqual([2]);
    // joué par node -e (test/golden-master-l1032.test.ts:364 : l'horloge figée, ecoule ≥ 80), directement ou par une variable
    expect(lignes("const code = 'const a = Date.now(); attendre(120); console.log(Date.now() - a)';\nconst e = execFileSync(process.execPath, ['-e', code]);\nexpect(Number(e)).toBeGreaterThanOrEqual(80);")).toEqual([3]);
    expect(lignes("const e = execFileSync('node', ['--eval', 'console.log(performance.now())']);\nexpect(Number(e)).toBeLessThan(80);")).toEqual([2]);
    expect(lignes("const e = execFileSync('node', ['-e', 'console.log(1)', 'performance.now()']);\nexpect(Number(e)).toBeLessThan(80);")).toEqual([]);
  });
});
