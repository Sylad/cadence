// L854 (retrait des vagues R5) : `cadence inspect` lit les états de `cadence run` au lieu du journal de vague. Reprend les bords vivants de L627
// (temps par lot, pertes classées, niveau de détection, récidive, lot du plan, reprises du lead, tableau, résumé du tour, commande) et de L741
// (cause traitée par un lot terminé après le jour inspecté). Les attentes de ressource de L644 étaient lues dans le journal de vague : sans vague, plus d'objet.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { inspectRuns, measureRuns, parseRetakes, renderInspection, runDays, tourSummary, type Inspection, type PlanLot } from '../src/inspect/inspect.js';
import { inspectFolder, tourInspectLines } from '../src/inspect/inspect-read.js';
import type { ProjectRun } from '../src/perf/perf-runs.js';
import { tempDir, testPackage } from './helpers.js';

const D1 = '2026-11-05';
const D2 = '2026-11-06';
let seq = 0;
/** Un run fini du projet alpha, de `debut` (heure du jour `day`) à `fin`, avec les champs donnés. */
function etat(lot: string, day: string, over: Partial<ProjectRun> = {}, from = '10:00', to = '10:30'): ProjectRun {
  seq++;
  return { id: `r${seq}`, repo: '/x/alpha', project: 'alpha', lot, etat: 'integre', debut: `${day}T${from}:00.000Z`, fin: `${day}T${to}:00.000Z`, ...over };
}
const plan = (...lots: Array<Partial<PlanLot> & { title: string }>): PlanLot[] => lots.map((l, i) => ({ project: 'alpha', id: `P${i + 1}`, status: 'todo', ...l }));

describe('cadence inspect sur les runs (L854) — temps et pertes', () => {
  it('le temps d\'un lot : ses runs finis du jour, minutes de mur, minutes et nombre de portes, sessions, corrections par niveau et fin du dernier run', () => {
    const { lots, losses } = measureRuns([
      etat('L1', D2, { etat: 'porte-rouge', portes: [{ ok: false, duree_s: 120, fin: `${D2}T09:10:00.000Z` }, { ok: true, duree_s: 60, fin: `${D2}T09:30:00.000Z` }], passes: [{}, {}], corrections: [{}] }, '09:00', '09:40'),
      etat('L1', D2, { correction_revue: true, passes: [{}], portes: [] }, '10:00', '10:15'),
      etat('L2', D2, { etat: 'en-cours' }),
      etat('L3', D2, { fin: undefined }),
      etat('L4', D2, { lot: undefined }),
    ]);
    expect(lots).toEqual([{ lot: 'alpha:L1', runs: 2, minutes: 55, gateMinutes: 3, gates: 2, sessions: 3, fixes: { porte: 1, revue: 1 }, last: 'integre',
      readings: [expect.objectContaining({ mode: null, pieces: null, bytes: null }), expect.objectContaining({ mode: null, pieces: null, bytes: null })] }]);
    expect(losses.map((l) => [l.category, l.cause, l.minutes, l.level])).toEqual([
      ['porte rouge', 'tests rouges à la porte', 22, 'porte'],
      ['rendu au lead', 'porte rouge après corrections', 40, 'porte'],
      ['correction après revue', 'revue non conforme', 15, 'revue'],
    ]);
  });

  it('chaque fin rendue au lead a sa cause et son niveau ; un refus d\'intégration garde son motif sans détail ; un run intégré sans correction ne perd rien', () => {
    const { losses } = measureRuns([
      etat('L1', D2, { etat: 'refus-integration', detail: 'intégration refusée : tests rouges au sommet intégré (npx vitest run)' }),
      etat('L2', D2, { etat: 'conflit' }),
      etat('L3', D2, { etat: 'sans-commit' }),
      etat('L4', D2, { etat: 'echec' }),
      etat('L5', D2, { etat: 'refus-integration' }),
      etat('L6', D2),
    ]);
    expect(losses.map((l) => [l.lot, l.category, l.cause, l.level])).toEqual([
      ['alpha:L1', 'refus d\'intégration', 'tests rouges au sommet intégré', 'intégration'],
      ['alpha:L2', 'conflit', 'conflit de rebase', 'intégration'],
      ['alpha:L3', 'rendu au lead', 'run sans commit', 'commit'],
      ['alpha:L4', 'rendu au lead', 'échec du run', null],
      ['alpha:L5', 'refus d\'intégration', 'refus sans motif', 'intégration'],
    ]);
  });

  it('un lot dont l\'id contient « / » (sous-tâche) compte ; un run clos sans fin lue est daté par sa clôture', () => {
    const s = etat('Q4/donnees-12', D2, { fin: undefined, clos: { date: `${D2}T11:00:00.000Z` } as never, etat: 'porte-rouge' });
    expect(measureRuns([s]).lots[0]).toMatchObject({ lot: 'alpha:Q4/donnees-12', minutes: 60 });
    expect(runDays([s, etat('L1', D1), etat('L2', D1, { etat: 'attente' })])).toEqual([D2, D1]);
  });

  it('les reprises du lead lues dans git comptent le jour où elles tombent, sans durée mesurée', () => {
    const log = [`${D2}T10:00:00+00:00 plan: L1 correctif du lead (tests)`, `${D2}T11:00:00+00:00 plan: L2 rebase du lead`, `${D2}T12:00:00+00:00 feat(L3): autre chose`, 'illisible plan: L4 correctif du lead'].join('\n');
    const retakes = parseRetakes(log, 'alpha');
    expect(retakes.map((r) => [r.lot, r.cause])).toEqual([['alpha:L1', 'correctif du lead'], ['alpha:L2', 'rebase du lead']]);
    const i = inspectRuns([etat('L9', D2)], D2, [], [...retakes, { lot: 'alpha:L5', cause: 'correctif du lead', at: Date.parse(`${D1}T10:00:00Z`) }]);
    expect(i.causes.map((c) => [c.category, c.cause, c.count, c.minutes])).toEqual([['reprise du lead', 'correctif du lead', 1, null], ['reprise du lead', 'rebase du lead', 1, null]]);
    expect(renderInspection(i).join('\n')).toContain('correctif du lead : durée dans git, non mesurée');
  });
});

describe('cadence inspect sur les runs (L854) — récidive et plan', () => {
  const conflit = (day: string) => etat('L1', day, { etat: 'conflit' });
  const rouge = (day: string) => etat('L2', day, { etat: 'sans-commit' }, '10:00', '12:00');

  it('une cause déjà vue un jour d\'avant est une récidive et passe en tête, même avec moins de minutes ; un jour plus récent n\'est pas « déjà vu »', () => {
    const states = [conflit(D1), conflit(D2), rouge(D2), conflit('2026-11-07')];
    const i = inspectRuns(states, D2, []);
    expect(i.causes.map((c) => [c.cause, c.recidive, c.seenIn])).toEqual([['conflit de rebase', true, [D1]], ['run sans commit', false, []]]);
    expect(i.lostMinutes).toBe(150);
    expect(i.totalMinutes).toBe(150);
  });

  it('la cause se rattache au lot du plan de son projet : ouvert, « au plan » sans proposition ; terminé, la commande raf add est proposée ; un autre projet n\'en dit rien', () => {
    const open = inspectRuns([conflit(D1), conflit(D2)], D2, plan({ title: 'Conflits de rebase à la reprise' }));
    expect(open.causes[0]).toMatchObject({ planLot: { id: 'alpha:P1', status: 'todo' }, proposal: null, recidive: true });
    expect(renderInspection(open).join('\n')).toContain('    au plan : alpha:P1 (todo)');
    const done = inspectRuns([conflit(D2)], D2, plan({ title: 'conflits de rebase', status: 'done', finished: D1 }));
    expect(done.causes[0]!.proposal).toMatch(/^raf add --estimate 0\.25 -- "conflit de rebase : .* ; mesure : 0 conflit « conflit de rebase » par jour"$/);
    expect(renderInspection(done).join('\n')).toContain('lot du plan à relire : alpha:P1 (done) ; proposition : raf add');
    const other = inspectRuns([conflit(D2)], D2, [{ project: 'beta', id: 'B1', title: 'conflits de rebase', status: 'todo' }, ...plan({ title: 'un conflit', status: 'todo' })]);
    expect(other.causes[0]!.planLot).toBeNull();
  });

  it('L741 — une cause traitée par un lot terminé après le jour inspecté n\'est ni une récidive ni une proposition ; terminé avant, le jour même ou sans date : récidive et proposition', () => {
    const after = inspectRuns([conflit(D1), conflit(D2)], D2, plan({ title: 'conflits de rebase', status: 'done', finished: '2026-11-12' }));
    expect(after.causes[0]).toMatchObject({ recidive: false, proposal: null, planLot: { id: 'alpha:P1', finished: '2026-11-12', after: true } });
    expect(renderInspection(after).join('\n')).toContain('traitée après ce jour : alpha:P1 (done le 2026-11-12), à mesurer sur les runs suivants');
    expect(tourSummary(after)).toBeNull();
    for (const finished of [D1, D2, undefined]) {
      const c = inspectRuns([conflit(D1), conflit(D2)], D2, plan({ title: 'conflits de rebase', status: 'done', ...(finished ? { finished } : {}) })).causes[0]!;
      expect([finished, c.recidive, c.proposal !== null]).toEqual([finished, true, true]);
    }
  });
});

describe('cadence inspect sur les runs (L854) — tableau et résumé', () => {
  it('le tableau : en-tête du jour, une ligne par lot (colonne élargie au plus long id), les corrections par niveau, une ligne par cause avec son niveau', () => {
    const i = inspectRuns([etat('L1', D1, { etat: 'conflit' }), etat('L1', D2, { etat: 'conflit', corrections: [{}], portes: [{ ok: false, duree_s: 60, fin: `${D2}T10:10:00.000Z` }, { ok: true, duree_s: 60, fin: `${D2}T10:20:00.000Z` }] }), etat('Q4/donnees-123456', D2, { correction_revue: true })], D2, []);
    const out = renderInspection(i);
    expect(out[0]).toBe(`inspection des runs du ${D2} : 2 lot(s), 60 min de runs, 60 min perdues`);
    const width = 'alpha:Q4/donnees-123456'.length + 2;
    expect(out[1]).toBe(`${'lot'.padEnd(width)}runs  minutes  porte   portes  sessions  mode     fin`);
    expect(out[2]).toBe(`${'alpha:L1'.padEnd(width)}1     30       2       2       0         n/d      conflit`);
    expect(out[3]!.startsWith('alpha:Q4/donnees-123456  1     30')).toBe(true);
    expect(out[4]).toBe('compactages : non mesurés (2 run(s))'); // L1304 : ces états n'ont pas la mesure
    expect(out[5]).toBe('corrections : 2, détectées à la porte : 1, à la revue : 1');
    expect(out).toContain(`⚠ conflit · conflit de rebase : 30 min, 1 fois, 1 lot(s) · détectée à : intégration · RÉCIDIVE (déjà vue : ${D1})`);
    const rouge = out.indexOf('- porte rouge · tests rouges à la porte : 11 min, 1 fois, 1 lot(s) · détectée à : porte');
    expect(out.slice(rouge + 1, rouge + 3)).toEqual(['    porte rouge 1 min + correction et attentes 9 min + porte rejouée 1 min',
      '    11 min retirée(s) du total perdu : la perte du run entier les compte déjà']);
    expect(renderInspection(inspectRuns([etat('L1', D2)], D2, []))).toEqual([`inspection des runs du ${D2} : 1 lot(s), 30 min de runs, 0 min perdues`, expect.any(String), expect.any(String), 'compactages : non mesurés (1 run(s))', 'aucune perte mesurée']);
  });

  it('le résumé du tour ne dit que la première récidive, avec sa proposition ou son lot du plan ; rien sans récidive', () => {
    const states = [etat('L1', D1, { etat: 'conflit' }), etat('L1', D2, { etat: 'conflit' }), etat('L2', D1, { etat: 'echec' }), etat('L2', D2, { etat: 'echec' }, '09:00', '09:05')];
    const line = tourSummary(inspectRuns(states, D2, []))!;
    expect(line).toMatch(/^⚠ inspect 2026-11-06 : récidive « conflit de rebase » \(conflit, 30 min, déjà vue 1 jour\(s\) d'avant\) · raf add /);
    expect(tourSummary(inspectRuns(states, D2, plan({ title: 'conflits de rebase' })))).toContain('· au plan : alpha:P1 (todo)');
    expect(tourSummary(inspectRuns([etat('L1', D2, { etat: 'conflit' })], D2, []))).toBeNull();
  });
});

/** Un dossier parent avec le projet alpha (plan et git) et ses états de run sous `.cadence-run`, datés de leur fin. */
function dossier(states: ProjectRun[], planYaml = ''): string {
  const root = tempDir();
  const repo = join(root, 'alpha');
  mkdirSync(join(repo, '.cadence'), { recursive: true });
  writeFileSync(join(repo, '.cadence', 'raf.yaml'), `version: 1\nproject: "alpha"\nprefix: L\nlots:\n${planYaml}`);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const dir = join(root, '.cadence-run');
  mkdirSync(dir, { recursive: true });
  for (const s of states) {
    const { project: _p, fin, ...rest } = s;
    const f = join(dir, `alpha-${s.id}.json`);
    writeFileSync(f, JSON.stringify({ ...rest, repo }));
    if (fin) utimesSync(f, new Date(fin), new Date(fin));
  }
  return root;
}
function go(cwd: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd, env: { CADENCE_HOME: join(cwd, 'home') }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(`${D2}T12:00:00Z`) }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/**
 * L1386 : de vrais états de `cadence run` (test/fixtures/run-etats-l795, noms retirés, fin réelle dans fins.json) ; leurs portes, d'avant L838, manquent :
 * les durées 395 s (rouge) et 854 s (verte) sont celles du ticket #107, notées au plan (L1386), sous la forme que porte-run.ts écrit.
 */
const ETATS = join(import.meta.dirname, 'fixtures', 'run-etats-l795');
function reel(id: string, over: Partial<ProjectRun> = {}): ProjectRun {
  const lire = (f: string) => JSON.parse(readFileSync(join(ETATS, f), 'utf8'));
  return { ...lire(`alpha-${id}.json`), project: 'alpha', fin: lire('fins.json')[`alpha-${id}.json`], ...over };
}
const INTEGRE = '20261120124739-1613704', J20 = '2026-11-20';
const porte = (ok: boolean, duree_s: number, fin: string) => ({ ciblee: false, ok, duree_s, fin });
const ROUGE = porte(false, 395, `${J20}T13:05:00.000Z`), VERTE = porte(true, 854, `${J20}T13:50:00.000Z`);
const rougeDe = (i: Inspection) => i.causes.find((c) => c.category === 'porte rouge');

describe('cadence inspect sur les runs — une porte rouge compte jusqu\'au vert suivant (L1386, #107)', () => {
  it('le cas du ticket : 395 s + correction + 854 s, le temps de la porte rouge au verdict vert, et non 6,6 min ; --json et texte donnent les trois parts', () => {
    const root = dossier([reel(INTEGRE, { portes: [ROUGE, VERTE] })]);
    const i = JSON.parse(go(root, 'inspect', '--json').out);
    const total = Math.round((Date.parse(VERTE.fin) - Date.parse(ROUGE.fin) + 395_000) / 6000) / 10;
    expect(total).toBe(51.6);
    expect(rougeDe(i)).toMatchObject({ minutes: total, parts: { gate: 6.6, fix: 30.8, replay: 14.2 }, noGreen: 0, alreadyCounted: 0, count: 1 });
    expect(i.lostMinutes).toBe(total);
    const texte = go(root, 'inspect').out;
    expect(texte).toContain('- porte rouge · tests rouges à la porte : 51.6 min, 1 fois');
    expect(texte).toContain('    porte rouge 6.6 min + correction et attentes 30.8 min + porte rejouée 14.2 min');
    expect(texte).not.toContain('sans porte verte');
  });

  it('deux rouges puis un vert : bout à bout jusqu\'au vert, une seule fois ; une porte verte d\'après n\'ajoute rien ; la somme des parts égale le total', () => {
    const rouge2 = porte(false, 400, `${J20}T13:25:00.000Z`), apres = porte(true, 60, `${J20}T13:54:00.000Z`);
    const c = rougeDe(inspectRuns([reel(INTEGRE, { portes: [ROUGE, rouge2, VERTE, apres] })], J20, []))!;
    expect(c).toMatchObject({ count: 2, noGreen: 0, parts: { gate: 13.3, replay: 14.2 } });
    expect(c.minutes).toBeCloseTo(51.6, 0);
    expect(Math.round((c.parts!.gate + c.parts!.fix + c.parts!.replay) * 10) / 10).toBe(c.minutes);
  });

  it('plusieurs rouges de suite : les durées ne sont arrondies qu\'une fois, le temps perdu ne dépasse jamais celui du run', () => {
    const a = (s: number) => new Date(Date.parse(`${J20}T13:00:00.000Z`) + s * 1000).toISOString();
    const portes = [0, 1, 2, 3, 4].map((n) => porte(n === 4, 396, a((n + 1) * 399))); // 3 s entre deux portes : 5 × 399 s moins les 3 premières, 33,2 min
    const i = inspectRuns([reel(INTEGRE, { debut: a(0), fin: a(1996), portes, etapes: [{ nom: 'fin', depuis: a(1996) }] })], J20, []);
    expect(i).toMatchObject({ totalMinutes: 33.3, lostMinutes: 33.2 });
    const { gate, fix, replay } = rougeDe(i)!.parts!;
    expect([gate, fix, replay]).toEqual([26.4, 0.2, 6.6]);
    // suite trouvée par tirage au hasard (relecture) : au demi-dixième près, l'ordre des additions donnait une somme à 0,1 du total
    const fins = [[false, 831.7, '14:14.290'], [false, 738.2, '26:47.669'], [false, 736.4, '39:28.345'], [true, 268.3, '44:19.590']] as const;
    const c = rougeDe(inspectRuns([reel(INTEGRE, { portes: fins.map(([ok, s, t]) => porte(ok, s, `${J20}T13:${t}Z`)) })], J20, []))!;
    expect(Math.round((c.parts!.gate + c.parts!.fix + c.parts!.replay) * 10) / 10).toBe(c.minutes);
  });

  it('fini sans vert : compté jusqu\'à la fin que le run a écrite, pas jusqu\'à sa clôture, et dit ; le run entier, déjà perdu, n\'est pas compté deux fois', () => {
    const fini = reel('20261117115936-2839035', { fin: undefined, portes: [porte(false, 395, '2026-11-17T13:05:00.000Z')],
      etapes: [{ nom: 'session', depuis: '2026-11-17T11:59:37.134Z' }, { nom: 'fin', depuis: '2026-11-17T13:20:00.000Z' }] });
    const jour = runDays([fini])[0]!, i = inspectRuns([fini], jour, []);
    expect(rougeDe(i)).toMatchObject({ minutes: 21.6, parts: { gate: 6.6, fix: 15, replay: 0 }, noGreen: 1, alreadyCounted: 21.6 });
    expect(i.lostMinutes).toBe(i.totalMinutes);
    expect(renderInspection(i)).toContain('    1 porte(s) rouge(s) sans porte verte ensuite : comptée(s) jusqu\'à la fin du run');
    // sans étape « fin » écrite : la fin lue de l'état
    expect(rougeDe(inspectRuns([reel(INTEGRE, { etat: 'porte-rouge', portes: [ROUGE] })], J20, []))).toMatchObject({ parts: { gate: 6.6, fix: 50.1, replay: 0 }, noGreen: 1 });
  });

  it('le vert d\'un autre run du même lot ne clôt pas la perte', () => {
    const autre = reel('20261120140054-1782282', { portes: [porte(true, 300, `${J20}T14:20:00.000Z`)] });
    expect(rougeDe(inspectRuns([reel(INTEGRE, { etat: 'porte-rouge', portes: [ROUGE] }), autre], J20, []))).toMatchObject({ count: 1, noGreen: 1, parts: { replay: 0 } });
  });
});

describe('cadence inspect sur les runs (L854) — commande', () => {
  it('lit le dernier jour de runs, --jour en nomme un, --json donne l\'inspection ; --wave, un jour sans run, un dossier sans run et deux dossiers sont refusés', () => {
    const root = dossier([etat('L1', D1, { etat: 'conflit' }), etat('L7', D2)]);
    expect(go(root, 'inspect')).toMatchObject({ code: 0, out: expect.stringContaining(`inspection des runs du ${D2} : 1 lot(s)`) });
    { const r = go(root, 'inspect', '--jour', D1); expect(r.err).toBe(''); expect(r.out).toContain('conflit de rebase'); }
    expect(JSON.parse(go(root, 'inspect', '--json').out)).toMatchObject({ day: D2, causes: [], lots: [{ lot: 'alpha:L7' }] });
    expect(go(root, 'inspect', '--wave', '2026-11-06-0900')).toMatchObject({ code: 1, err: expect.stringContaining('--jour') });
    expect(go(root, 'inspect', '--jour', '2026-11-04')).toMatchObject({ code: 1, err: expect.stringContaining('aucun run fini le 2026-11-04') });
    expect(go(root, 'inspect', '--jour', '06-11')).toMatchObject({ code: 1, err: expect.stringContaining('--jour invalide') });
    expect(go(root, 'inspect', tempDir())).toMatchObject({ code: 1, err: expect.stringContaining('aucun run fini de cadence run') });
    expect(go(root, 'inspect', 'a', 'b')).toMatchObject({ code: 2, err: expect.stringContaining('argument en trop « b » — usage : cadence inspect') });
  });

  it('lit les reprises du lead dans le git du projet, et le plan du projet pour le lot qui traite la cause', () => {
    const root = dossier([etat('L1', D2)], '  - id: L3\n    title: "rebase du lead à supprimer"\n    status: todo\n');
    const repo = join(root, 'alpha');
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'plan: L1 rebase du lead'], { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: `${D2}T10:00:00Z`, GIT_COMMITTER_DATE: `${D2}T10:00:00Z` } });
    const i = inspectFolder(root);
    expect(i.causes.map((c) => [c.category, c.cause, c.lots, c.planLot?.id])).toEqual([['reprise du lead', 'rebase du lead', ['alpha:L1'], 'alpha:L3']]);
  });

  it('lancé depuis le projet lui-même, ses runs prennent son nom et son plan est lu', () => {
    const root = dossier([etat('L1', D1, { etat: 'conflit' }), etat('L1', D2, { etat: 'conflit' })], '  - id: L3\n    title: "conflits de rebase"\n    status: todo\n');
    const repo = join(root, 'alpha');
    // Le projet lancé seul : ses runs sont dans le .cadence-run de son dossier parent, comme run.ts les écrit.
    const i = inspectFolder(repo);
    expect(i.lots.map((l) => l.lot)).toEqual(['alpha:L1']);
    expect(i.causes[0]).toMatchObject({ recidive: true, planLot: { id: 'alpha:L3' } });
  });

  it('le tour du lead ajoute la récidive du dernier jour de runs après les projets, et rien sans récidive', () => {
    const plan1 = '  - id: L1\n    title: "t"\n    status: todo\n';
    const tour = (root: string) => go(root, 'lead', 'tour', root).out.split('\n');
    const recid = dossier([etat('L1', D1, { etat: 'conflit' }), etat('L1', D2, { etat: 'conflit' })], plan1);
    expect(tourInspectLines(recid)[0]).toMatch(/^⚠ inspect 2026-11-06 : récidive « conflit de rebase »/);
    expect(tour(recid).some((l) => l.startsWith('⚠ inspect 2026-11-06 : récidive « conflit de rebase »'))).toBe(true);
    const calme = dossier([etat('L1', D1, { etat: 'conflit' }), etat('L1', D2)], plan1);
    expect(tour(calme).some((l) => l.includes('inspect'))).toBe(false);
    expect(tourInspectLines(tempDir())).toEqual([]);
  });

  it('R6 (L627) — `cadence inspect` lancé par bin/cadence.js imprime le tableau du dernier jour de runs et sort en 0', () => {
    const root = dossier([etat('L1', D2)]);
    const r = spawnSync(process.execPath, [join(testPackage(), 'bin/cadence.js'), 'inspect', root], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`inspection des runs du ${D2} : 1 lot(s)`);
  });
});
