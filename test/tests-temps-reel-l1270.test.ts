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
    expect(EXCEPTIONS['test/salle-moteur-l1126.test.ts']).toBe(1); // la médiane des lectures (200 ms) ; la part de processeur n'y est plus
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

  it('le cliquet : un fichier neuf qui juge un temps réel est refusé avec le conseil ; une exception plus large que son compte est à baisser', () => {
    const d = tempDir();
    mkdirSync(join(d, 'test'), { recursive: true });
    mkdirSync(join(d, 'v2', 'test'), { recursive: true });
    writeFileSync(join(d, 'test', 'neuf.test.ts'), "it('x', () => { const t0 = performance.now(); calcul(); expect(performance.now() - t0).toBeLessThan(50); });\n");
    writeFileSync(join(d, 'v2', 'test', 'ancien.test.ts'), "it('x', () => { const t0 = Date.now(); calcul(); expect(Date.now() - t0).toBeLessThan(50); });\n");
    const r = releve(d, { 'v2/test/ancien.test.ts': 2, 'test/parti.test.ts': 1 });
    expect(r.refus).toHaveLength(1);
    expect(r.refus[0]).toMatch(/^test\/neuf\.test\.ts : 1 jugement\(s\) de temps réel, 0 permis — horloge injectée/);
    expect(r.refus[0]).toContain('test/neuf.test.ts:1 expect(performance.now() - t0).toBeLessThan(50)');
    expect(r.aBaisser).toEqual([
      'v2/test/ancien.test.ts : 1 jugement(s) de temps réel, l\'exception en permet 2 : la baisser dans scripts/tests-temps-reel.mjs',
      'test/parti.test.ts : aucun jugement de temps réel (ou fichier absent), l\'exception en permet 1 : la retirer de scripts/tests-temps-reel.mjs',
    ]);
    expect(releve(d, { 'test/neuf.test.ts': 1, 'v2/test/ancien.test.ts': 1 })).toEqual({ comptes: { 'test/neuf.test.ts': 1, 'v2/test/ancien.test.ts': 1 }, refus: [], aBaisser: [] });
  });
});
