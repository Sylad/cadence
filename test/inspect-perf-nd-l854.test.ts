// L854, revue r1 : ce que les états de run ne mesurent pas se dit n/d, jamais 0. `cadence inspect` sur un run sans `portes` (cadence d'avant L838),
// la branche « corrections sans portes » (M11), la fenêtre de récidive de 30 jours de runs (M12), les bornes de `runsBetween` (M3, run clos daté par sa
// clôture comme inspect) et, en `perf --json`, escalades, instables, écartés et précheck à null quand aucun journal ne les mesure.
import { describe, expect, it } from 'vitest';
import { inspectRuns, measureRuns, renderInspection, tourSummary } from '../src/inspect/inspect.js';
import { computePerf, perfWindows } from '../src/perf/perf.js';
import { runJournals, runsBetween, type ProjectRun } from '../src/perf/perf-runs.js';
import { run } from '../src/cli.js';

const D = '2026-11-06';
let seq = 0;
function etat(lot: string, day: string, over: Partial<ProjectRun> = {}, from = '10:00', to = '10:30'): ProjectRun {
  seq++;
  return { id: `n${seq}`, repo: '/x/alpha', project: 'alpha', lot, etat: 'integre', debut: `${day}T${from}:00.000Z`, fin: `${day}T${to}:00.000Z`, ...over };
}

describe('inspect : portes non mesurées (run sans champ portes, d\'avant L838)', () => {
  it('sans portes, la porte et les portes du lot sont n/d (null), jamais 0 ; avec portes, même vides, elles sont comptées', () => {
    const { lots } = measureRuns([etat('L1', D), etat('L2', D, { portes: [] }), etat('L3', D, { portes: [{ ok: true, duree_s: 90 }] }), etat('L4', D, { portes: [{ ok: true, duree_s: 60 }] }), etat('L4', D, {}, '11:00', '11:10')]);
    expect(lots.map((l) => [l.lot, l.gates, l.gateMinutes])).toEqual([['alpha:L1', null, null], ['alpha:L2', 0, 0], ['alpha:L3', 1, 1.5], ['alpha:L4', null, null]]);
    const out = renderInspection(inspectRuns([etat('L1', D)], D, []));
    expect(out[2]).toMatch(/^alpha:L1\s+1\s+30\s+n\/d\s+n\/d\s+0\s+n\/d\s+integre$/);
  });

  it('M11 — un run sans portes compte une perte « porte rouge » par correction, de durée non mesurée (null), jamais 0 min', () => {
    const { losses } = measureRuns([etat('L1', D, { corrections: [{}, {}] })]);
    expect(losses.map((l) => [l.category, l.minutes])).toEqual([['porte rouge', null], ['porte rouge', null]]);
    const i = inspectRuns([etat('L1', D, { corrections: [{}, {}] })], D, []);
    expect(i.causes[0]).toMatchObject({ category: 'porte rouge', count: 2, minutes: null, unmeasured: 2 });
    const text = renderInspection(i);
    expect(text).toContain('- porte rouge · tests rouges à la porte : durée n/d, 2 fois, 1 lot(s) · détectée à : porte');
    expect(text[0]).toBe(`inspection des runs du ${D} : 1 lot(s), 30 min de runs, 0 min perdues (+ 2 perte(s) de durée n/d)`);
    expect(text.join('\n')).not.toMatch(/tests rouges à la porte : 0 min/);
  });

  it('portes datées, chaque porte rouge est mesurée ; plus de corrections que de portes rouges : le reste est n/d, compté à part', () => {
    const i = inspectRuns([etat('L1', D, { corrections: [{}, {}], portes: [{ ok: false, duree_s: 120, fin: `${D}T10:10:00.000Z` }, { ok: true, duree_s: 60, fin: `${D}T10:15:00.000Z` }] })], D, []);
    expect(i.causes[0]).toMatchObject({ category: 'porte rouge', count: 2, minutes: 7, unmeasured: 1 });
    expect(renderInspection(i)).toContain('- porte rouge · tests rouges à la porte : 7 min (+ 1 de durée n/d), 2 fois, 1 lot(s) · détectée à : porte');
    // plus de portes rouges que de corrections (la dernière rend le run) : une perte par porte rouge, toutes mesurées
    const j = inspectRuns([etat('L1', D, { etat: 'porte-rouge', corrections: [{}], portes: [{ ok: false, duree_s: 60, fin: `${D}T10:10:00.000Z` }, { ok: false, duree_s: 120, fin: `${D}T10:20:00.000Z` }] })], D, []);
    expect(j.causes.find((c) => c.category === 'porte rouge')).toMatchObject({ count: 2, minutes: 21, unmeasured: 0, noGreen: 2 });
  });

  it('une porte rouge sans heure de fin (état d\'avant la 3.6.0), ou aux heures qui se contredisent, est n/d : ni la porte seule, ni 0', () => {
    const fin = `${D}T10:10:00.000Z`, plusTot = `${D}T10:05:00.000Z`;
    for (const portes of [
      [{ ok: false, duree_s: 395 }, { ok: true, duree_s: 854 }], [{ ok: false, duree_s: 395, fin }, { ok: true, duree_s: 854 }],
      [{ ok: false, duree_s: 395, fin: 'hier' }, { ok: true, duree_s: 60, fin }], [{ ok: false, duree_s: 60, fin }, { ok: true, duree_s: 60, fin: plusTot }],
    ]) {
      const i = inspectRuns([etat('L1', D, { portes })], D, []);
      expect(i).toMatchObject({ lostMinutes: 0, unmeasured: 1, causes: [{ category: 'porte rouge', minutes: null, alreadyCounted: 0 }] });
      expect(renderInspection(i).join('\n')).not.toContain('correction et attentes');
    }
  });

  it('le résumé du tour dit n/d pour une récidive de durée non mesurée', () => {
    const rouge = (day: string) => etat('L1', day, { corrections: [{}] });
    expect(tourSummary(inspectRuns([rouge('2026-11-05'), rouge(D)], D, []))).toMatch(/récidive « tests rouges à la porte » \(porte rouge, durée n\/d, déjà vue 1 jour/);
  });

  it('les reprises du lead sont des pertes de durée non mesurée (null), dites « durée dans git, non mesurée »', () => {
    const i = inspectRuns([etat('L1', D)], D, [], [{ lot: 'alpha:L1', cause: 'rebase du lead', at: Date.parse(`${D}T10:00:00Z`) }]);
    expect(i.causes[0]).toMatchObject({ minutes: null, unmeasured: 1 });
    expect(renderInspection(i)).toContain('- reprise du lead · rebase du lead : durée dans git, non mesurée, 1 fois, 1 lot(s)');
  });
});

describe('inspect : la récidive se cherche dans les 30 jours de runs d\'avant (M12)', () => {
  it('une cause vue au 30e jour de runs d\'avant est une récidive ; vue seulement au 31e, non', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 9, 31 + n)).toISOString().slice(0, 10);
    const states: ProjectRun[] = [etat('L1', day(0), { etat: 'conflit' }), etat('L2', day(0), { etat: 'sans-commit' })];
    for (let k = 1; k <= 31; k++) states.push(etat('L9', day(-k)));
    states.push(etat('L1', day(-30), { etat: 'conflit' }), etat('L2', day(-31), { etat: 'sans-commit' }));
    const i = inspectRuns(states, day(0), []);
    expect(i.causes.map((c) => [c.cause, c.recidive, c.seenIn])).toEqual([['conflit de rebase', true, [day(-30)]], ['run sans commit', false, []]]);
  });
});

describe('runsBetween : bornes de cadence corrections', () => {
  const at = (debut: string, over: Partial<ProjectRun> = {}) => etat('L1', D, { debut, fin: '2026-11-06T12:00:00.000Z', ...over });
  it('M3 — --since est strict : un run commencé à la borne même est écarté, une milliseconde après il compte', () => {
    const pile = at('2026-11-06T10:00:00.000Z');
    const apres = at('2026-11-06T10:00:00.001Z');
    expect(runsBetween([pile, apres], undefined, '2026-11-06T10:00:00.000Z')).toEqual([apres]);
  });

  it('--until date un run clos par sa clôture, comme inspect : clos avant la borne il compte, clos après il est écarté ; un run sans fin ni clôture est écarté', () => {
    const clos = (date: string) => at('2026-11-06T09:00:00.000Z', { fin: undefined, etat: 'porte-rouge', clos: { date } });
    const avant = clos('2026-11-06T11:00:00.000Z');
    const apres = clos('2026-11-06T13:00:00.000Z');
    const sansFin = at('2026-11-06T09:00:00.000Z', { fin: undefined });
    expect(runsBetween([avant, apres, sansFin], '2026-11-06T12:00:00.000Z')).toEqual([avant]);
    // la borne est incluse : clos à la borne même, il compte
    expect(runsBetween([clos('2026-11-06T12:00:00.000Z')], '2026-11-06T12:00:00.000Z')).toHaveLength(1);
  });
});

describe('perf --json : escalades, instables, écartés et précheck à null quand aucun journal ne les mesure', () => {
  const today = '2026-11-24';
  it('sur les seuls runs de cadence run, ces blocs sont null (non mesurés), pas des 0', () => {
    const journals = runJournals([etat('L1', '2026-11-20')], () => ({ id: 'L1' }));
    const r = computePerf({ journals, plans: new Map(), cache: new Map(), windows: perfWindows(today), today });
    expect(r.escalations).toEqual({ current: null, previous: null });
    expect(r.instables).toEqual({ current: null, previous: null });
    expect(r.ecartes).toEqual({ current: null, previous: null });
    expect(r.precheck.verdicts).toEqual({ current: null, previous: null });
    expect(r.precheck.cost).toEqual({ current: null, previous: null });
  });

  it('cadence perf --json sur un dossier de runs rend ces champs à null et le texte n\'imprime ni escalade ni instables', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tempDir } = await import('./helpers.js');
    const dir = tempDir();
    mkdirSync(join(dir, 'alpha', '.cadence'), { recursive: true });
    writeFileSync(join(dir, 'alpha', '.cadence', 'raf.yaml'), 'version: 1\nproject: "alpha"\nprefix: L\nlots:\n  - id: L1\n    title: "t"\n    status: done\n    estimate: 1\n    created: 2026-11-10\n    finished: 2026-11-20\n');
    mkdirSync(join(dir, '.cadence-run'), { recursive: true });
    writeFileSync(join(dir, '.cadence-run', 'alpha-r1.json'), JSON.stringify({ id: 'r1', repo: join(dir, 'alpha'), lot: 'L1', etat: 'integre', debut: '2026-11-20T10:00:00.000Z', cout_usd: 1 }));
    const go = async (...a: string[]) => {
      const out: string[] = [];
      const code = await run(['perf', ...a], { cwd: dir, env: { RAF_TODAY: today }, out: (l) => out.push(l), err: () => {}, now: () => new Date(`${today}T12:00:00`) });
      return { code, text: out.join('\n') };
    };
    const json = await go('--json');
    expect(json.code).toBe(0);
    const data = JSON.parse(json.text);
    expect([data.escalations.current, data.instables.current, data.ecartes.current, data.precheck.verdicts.current, data.precheck.cost.current]).toEqual([null, null, null, null, null]);
    const text = await go();
    expect(text.code).toBe(0);
    expect(text.text).not.toMatch(/escalades de modèle|tests instables|hors vague/);
    expect(text.text).toContain('lots rendus au lead puis terminés à la main');
    // la ligne d'indicateur de la section « Interventions du lead » porte le nouveau libellé (filtrée par lui : un libellé resté ailleurs la ferait disparaître)
    const lines = text.text.split('\n');
    const section = lines.indexOf('Interventions du lead');
    expect(lines[section + 1]).toMatch(/^\s*.?\s*lots rendus terminés à la main\b/);
  });
});

describe('aide de cadence perf : rien de ce qui vaut n/d sur des runs', () => {
  it('la ligne de cadence perf ne promet plus les tokens par estimate ni la part de la revue, et garde délais, durées et coût', async () => {
    const out: string[] = [];
    await run(['help'], { cwd: process.cwd(), env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date() });
    const line = out.join('\n').split('\n').find((l) => l.trimStart().startsWith('cadence perf '))!;
    expect(line).toBeDefined();
    expect(line).not.toMatch(/tokens|part de la revue/);
    expect(line).toContain('délais création → done → livraison, durée de mur par étape, coût par lot livré');
  });
});
