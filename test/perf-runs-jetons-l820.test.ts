// L820 (suite de L795) : cadence run garde les jetons de chaque passe dans son état ; cadence perf en remplit « tokens par lot » et « part des tokens
// de revue » d'un lot fait par run. Avec les suites mineures de L795 (L821) : un même run lu dans deux fichiers compte une fois ; sans grille de prix,
// un lot sans aucun montant est n/d, jamais 0.
import { describe, expect, it } from 'vitest';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { costedWithoutGrid } from '../src/perf/perf-runs.js';
import { tempDir } from './helpers.js';

const TODAY = '2026-12-07';
const GRID = 'perf:\n  prices:\n    opus: { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 30 }\n  currency: "$"\n';

function root(lots: { id: string; estimate?: number }[]): string {
  const dir = tempDir();
  writeFileSync(join(dir, 'cadence.yaml'), GRID);
  mkdirSync(join(dir, 'alpha', '.cadence'), { recursive: true });
  const body = lots.map((l) => `  - id: ${l.id}\n    title: "t"\n    status: done\n    estimate: ${l.estimate ?? 1}\n    created: 2026-11-30\n    finished: 2026-12-06`).join('\n');
  writeFileSync(join(dir, 'alpha', '.cadence', 'raf.yaml'), `version: 1\nproject: "alpha"\nprefix: L\nlots:\n${body}\n`);
  mkdirSync(join(dir, '.cadence-run'), { recursive: true });
  return dir;
}
const jetons = (entree: number, ecriture: number, lecture: number, sortie: number, revue = 0) => ({ entree, ecriture_cache: ecriture, lecture_cache: lecture, sortie, revue });
/** Un état de run fini, écrit à `fin` (la date de dernière écriture est la fin du run). */
function state(dir: string, o: { id: string; lot: string; passes: unknown[]; fin?: string; cout?: number | null; file?: string; sub?: string }): void {
  const runDir = join(dir, o.sub ?? '.cadence-run');
  mkdirSync(runDir, { recursive: true });
  const path = join(runDir, o.file ?? `alpha-${o.id}.json`);
  writeFileSync(path, JSON.stringify({ id: o.id, repo: join(dir, 'alpha'), lot: o.lot, etat: 'integre', debut: '2026-12-06T08:00:00.000Z', modele: 'opus',
    ...(o.cout === null ? {} : { cout_usd: o.cout ?? 1 }), passes: o.passes }));
  const t = new Date(o.fin ?? '2026-12-06T09:00:00.000Z');
  utimesSync(path, t, t);
}
const passe = (j?: ReturnType<typeof jetons>) => ({ quoi: 'travail', modele: 'opus', raison: 'par défaut', ...(j ? { jetons: j } : {}) });
async function perf(dir: string) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(['perf', '--json'], { cwd: dir, env: { RAF_TODAY: TODAY }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(`${TODAY}T12:00:00`) });
  return { code, err, data: code === 0 ? (JSON.parse(out.join('\n')) as any) : null };
}

describe('cadence perf — jetons des lots faits par cadence run (L820)', () => {
  it('tokens par lot : entrée + écriture du cache + sortie de toutes les passes de tous les runs du lot ; part de revue : celle des agents de revue', async () => {
    const dir = root([{ id: 'L1' }, { id: 'L2' }, { id: 'L3', estimate: 0.5 }]);
    // L1 : deux sessions (travail, reprise) dans un run, puis un run de correction ; la lecture du cache ne compte pas
    state(dir, { id: '1', lot: 'L1', passes: [passe(jetons(10, 1000, 99_999, 90, 100)), passe(jetons(0, 400, 5000, 100))] });
    state(dir, { id: '2', lot: 'L1', passes: [passe(jetons(0, 300, 7000, 100, 200))], fin: '2026-12-06T10:00:00.000Z' });
    state(dir, { id: '3', lot: 'L2', passes: [passe(jetons(0, 900, 1, 100))] });
    state(dir, { id: '4', lot: 'L3', passes: [passe(jetons(0, 450, 0, 50, 500))] });
    const { code, data } = await perf(dir);
    expect(code).toBe(0);
    // L1 : 1100 + 500 + 400 = 2000 ; L2 : 1000 → médiane de l'estimate 1 : 1500
    expect(data.tokens.byEstimate['1'].current).toBe(1500);
    expect(data.tokens.byEstimate['1'].lots.current).toBe(2);
    expect(data.tokens.byEstimate['0.5'].current).toBe(500);
    // revue : 100 + 200 + 0 + 500 sur 2000 + 1000 + 500
    expect(data.tokens.reviewShare.current).toBeCloseTo(800 / 3500);
    // le coût reste le cout_usd des runs, pas les jetons rechiffrés par la grille
    expect(data.cost.perDelivered.current).toBe(1);
  });

  it('un run dont une session n\'a pas de jetons lisibles (arrêtée avant son result, état d\'avant L820) ne compte aucun jeton, jamais un compte partiel', async () => {
    const dir = root([{ id: 'L1' }, { id: 'L2' }]);
    state(dir, { id: '1', lot: 'L1', passes: [passe(jetons(0, 900, 0, 100)), passe()] });
    state(dir, { id: '2', lot: 'L2', passes: [passe({ ...jetons(0, 1, 0, 1), sortie: 'beaucoup' } as never)] });
    const { data } = await perf(dir);
    expect(data.tokens.byEstimate).toEqual({});
    expect(data.tokens.reviewShare.current).toBeNull();
    // sa durée et son coût restent mesurés
    expect(data.lotMinutes['1'].lots.current).toBe(2);
  });

  it('revue L820 — un lot à deux runs dont un sans jetons lisibles est n/d : jamais la somme du seul run qui en a', async () => {
    const dir = root([{ id: 'L1' }, { id: 'L2' }]);
    state(dir, { id: '1', lot: 'L1', passes: [passe(jetons(0, 900, 0, 100, 400))] });
    state(dir, { id: '2', lot: 'L1', passes: [passe()], fin: '2026-12-06T10:00:00.000Z' });
    state(dir, { id: '3', lot: 'L2', passes: [passe(jetons(0, 2900, 0, 100))] });
    const { data } = await perf(dir);
    // seul L2 compte : L1 n'est ni un lot à 1000 jetons, ni dans la part de revue
    expect(data.tokens.byEstimate['1'].current).toBe(3000);
    expect(data.tokens.byEstimate['1'].lots.current).toBe(1);
    expect(data.tokens.reviewShare.current).toBe(0);
    expect(data.lotMinutes['1'].lots.current).toBe(2);
  });

  it('un run sans agent de revue (état sans `revue`) compte ses jetons, et 0 de revue', async () => {
    const dir = root([{ id: 'L1' }]);
    const { revue: _sans, ...sansRevue } = jetons(0, 900, 0, 100);
    state(dir, { id: '1', lot: 'L1', passes: [passe(sansRevue as never)] });
    const { data } = await perf(dir);
    expect(data.tokens.byEstimate['1'].current).toBe(1000);
    expect(data.tokens.reviewShare.current).toBe(0);
  });

  it('L821 — un même run (son id) lu dans deux fichiers d\'état compte une fois : le fichier écrit en dernier', async () => {
    const dir = root([{ id: 'L1' }]);
    state(dir, { id: '1', lot: 'L1', passes: [passe(jetons(0, 900, 0, 100))], cout: 2, fin: '2026-12-06T09:00:00.000Z' });
    // la même course copiée sous un autre nom, écrite plus tard avec une passe de plus
    state(dir, { id: '1', lot: 'L1', file: 'copie.json', passes: [passe(jetons(0, 900, 0, 100)), passe(jetons(0, 0, 0, 500))], cout: 3, fin: '2026-12-06T11:00:00.000Z' });
    const { data } = await perf(dir);
    expect(data.durations.run.lots.current).toBe(1);
    expect(data.tokens.byEstimate['1'].current).toBe(1500);
    expect(data.cost.perDelivered.current).toBe(3);
  });

  it('L821 — sans grille de prix, un lot dont aucune étape ne porte de montant est n/d, pas 0 ; un run avec son montant se chiffre', () => {
    expect(costedWithoutGrid(null, [{ n: 1, kind: 'ux', status: 'ok' }])).toBe(false);
    expect(costedWithoutGrid(null, [])).toBe(false);
    expect(costedWithoutGrid(null, [{ n: 1, kind: 'run', status: 'ok', amount: 0.5 } as never, { n: 2, kind: 'ux', status: 'ok' }])).toBe(true);
    expect(costedWithoutGrid(null, [{ n: 1, kind: 'run', status: 'ok', amount: 0.5 } as never, { n: 2, kind: 'implement', status: 'ok', counted: 10 }])).toBe(false);
    expect(costedWithoutGrid({}, [{ n: 1, kind: 'ux', status: 'ok' }])).toBe(true);
  });
});
