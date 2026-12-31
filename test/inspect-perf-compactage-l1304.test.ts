// L1304 (#106) : `cadence inspect` et `cadence perf` disent le temps de compactage de chaque run, et le comptent comme perdu au-delà du seuil. Les mesures
// viennent du ticket #106 (run du 29-12 : 246 min, 22 compactages, 54 min) et du run 20261130180009-437552 (L856 : 51,6 min, 3 compactages, 247 202 ms).
import { describe, expect, it } from 'vitest';
import type { Compactages } from '../scripts/compactages-run.mjs';
import { inspectRuns, renderInspection } from '../src/inspect/inspect.js';
import { compactagesDesRuns, compactagesLines } from '../src/perf/perf-compactage.js';
import type { ProjectRun } from '../src/perf/perf-runs.js';

const TICKET: Compactages = { nombre: 22, ms: 54 * 60_000, sans_duree: 0, sessions_illisibles: 0, duree_s: 246 * 60, seuil_pct: 10 };
const L856: Compactages = { nombre: 3, ms: 247202, sans_duree: 0, sessions_illisibles: 0, duree_s: 3096, seuil_pct: 10 };
const run = (id: string, lot: string, minutes: number, plus: Partial<ProjectRun> = {}): ProjectRun => {
  const debut = Date.parse('2026-12-29T08:00:00Z');
  return { id, repo: '/p/beta', project: 'beta', lot, etat: 'integre', debut: new Date(debut).toISOString(), fin: new Date(debut + minutes * 60_000).toISOString(),
    portes: [], corrections: [], passes: [], ...plus } as ProjectRun;
};
const JOUR = '2026-12-29';

describe('cadence inspect', () => {
  it('au-delà du seuil : les minutes de compactage sont perdues, avec leur cause et une proposition', () => {
    const i = inspectRuns([run('r1', 'L11', 246, { compactages: TICKET })], JOUR, []);
    expect(i.lostMinutes).toBe(54);
    expect(i.causes).toMatchObject([{ category: 'compactage', cause: 'compactage au-delà du seuil', minutes: 54, count: 1, lots: ['beta:L11'], level: null }]);
    expect(i.compactions).toEqual([{ lot: 'beta:L11', run: 'r1', count: 22, minutes: 54, unknown: 0, missingSessions: 0, share: 22, threshold: 10, lost: true }]);
    const dit = renderInspection(i);
    expect(dit).toContain('compactages : 22 en 54 min, sur 1 run(s) mesuré(s)');
    expect(dit).toContain('compactage beta:L11 (r1) : 22 fois, 54 min (22 % du run), au-delà du seuil de 10 %');
    expect(i.causes[0]!.proposal).toMatch(/^raf add /);
  });
  it('sous le seuil : comptés et dits, sans perte', () => {
    const i = inspectRuns([run('r1', 'L856', 51.6, { compactages: L856 })], JOUR, []);
    expect(i.lostMinutes).toBe(0);
    expect(renderInspection(i)).toContain('compactage beta:L856 (r1) : 3 fois, 4.1 min (8 % du run)');
  });
  it('sans durée : « durée inconnue », minutes null, jamais 0', () => {
    const i = inspectRuns([run('r1', 'L856', 51.6, { compactages: { ...L856, ms: 0, sans_duree: 3 } })], JOUR, []);
    expect(i.compactions[0]).toMatchObject({ count: 3, minutes: null, unknown: 3, share: null, lost: false });
    const dit = renderInspection(i);
    expect(dit).toContain('compactage beta:L856 (r1) : 3 fois, durée inconnue');
    expect(dit).toContain('compactages : 3, durée inconnue, sur 1 run(s) mesuré(s)');
  });
  it('un run sans mesure est « non mesuré », un run mesuré sans compactage vaut 0 ; L11 et L118 restent distincts', () => {
    const zero = { ...L856, nombre: 0, ms: 0 };
    const i = inspectRuns([run('r1', 'L11', 60), run('r2', 'L118', 60, { compactages: zero })], JOUR, []);
    expect(i.compactions).toMatchObject([{ lot: 'beta:L11', count: null, minutes: null }, { lot: 'beta:L118', count: 0, minutes: 0 }]);
    expect(renderInspection(i)).toContain('compactages : 0, sur 1 run(s) mesuré(s), 1 non mesuré(s)');
    expect(renderInspection(inspectRuns([run('r1', 'L11', 60)], JOUR, []))).toContain('compactages : non mesurés (1 run(s))');
  });
  it('un run déjà perdu en entier n\'est pas compté deux fois ; une porte rouge, elle, s\'ajoute', () => {
    const perdu = inspectRuns([run('r1', 'L11', 246, { compactages: TICKET, etat: 'echec' })], JOUR, []);
    expect(perdu.lostMinutes).toBe(246);
    expect(renderInspection(perdu)).toContain('compactage beta:L11 (r1) : 22 fois, 54 min (22 % du run), au-delà du seuil de 10 %');
    const rouge = inspectRuns([run('r1', 'L11', 246, { compactages: TICKET, portes: [{ ok: false, duree_s: 600 }] })], JOUR, []);
    expect(rouge.lostMinutes).toBe(64);
  });
});

describe('cadence perf', () => {
  const windows = { current: { from: '2026-12-25', to: '2026-12-31', days: 7 }, previous: { from: '2026-12-18', to: '2026-12-24', days: 7 } } as Parameters<typeof compactagesDesRuns>[1];
  it('compte par run et par fenêtre, dépassement et runs non mesurés à part', () => {
    const m = compactagesDesRuns([run('r1', 'L11', 246, { compactages: TICKET }), run('r2', 'L856', 51.6, { compactages: { ...L856, sans_duree: 1 } }), run('r3', 'L3', 10)], windows);
    expect(m.previous).toBeNull();
    expect(m.current).toMatchObject({ runs: 3, mesures: 2, nombre: 25, minutes: 58.1, sansDuree: 1, auDela: 1, minutesPerdues: 54 });
    expect(m.current!.parRun.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(compactagesLines(m)).toEqual(['', 'Compactages (cadence run, L1304)',
      '  25 en 58.1 min, dont 1 de durée inconnue (2 run(s) mesuré(s) sur 3) · précédente n/d',
      '  au-delà du seuil (run.compactLossPercent) : 1 run(s), 54 min perdues',
      '  beta:L11 (r1) : 22 fois, 54 min (22 % du run)',
      '  beta:L856 (r2) : 3 fois, 4.1 min (8 % du run) et 1 de durée inconnue']);
  });
  it('au plus dix runs au texte, le reste dans --json ; rien de mesuré se dit, aucun run ne dit rien', () => {
    const beaucoup = Array.from({ length: 12 }, (_, n) => run(`r${n}`, `L${n}`, 246, { compactages: { ...TICKET, ms: (n + 1) * 60_000 } }));
    const lignes = compactagesLines(compactagesDesRuns(beaucoup, windows));
    expect(lignes.filter((l) => l.includes(' fois, '))).toHaveLength(10);
    expect(lignes.at(-1)).toBe('  +2 run(s) avec compactage (--json)');
    expect(compactagesLines(compactagesDesRuns([run('r1', 'L1', 5)], windows))[2]).toBe('  non mesurés (1 run(s)) · précédente n/d');
    expect(compactagesLines(compactagesDesRuns([], windows))).toEqual([]);
  });
});
