import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nextUp } from '../src/plan/audit.js';
import { apresState, apresWaiting, headOf } from '../src/plan/apres.js';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { tempDir } from './helpers.js';

// Revue L1018 (r1) : apres: vers un lot inconnu, lignes d'attente de raf now (« à lancer après ») et de lead tour (« attend »),
// raf quickwins et session start qui respectent RAF_TODAY, refus de raf apres.

const TODAY = '2026-12-02';

type L = { id: string; status?: string; finished?: string; apres?: string; after?: string[]; gate?: string; title?: string; estimate?: number; tasks?: string[] };

function planFile(lots: L[], dir = tempDir()): string {
  const body = lots
    .map((l) => {
      const f = [`  - id: ${l.id}`, `    title: ${JSON.stringify(l.title ?? `Lot ${l.id}`)}`, `    status: ${l.status ?? 'todo'}`, `    estimate: ${l.estimate ?? 1}`, '    created: 2026-11-20'];
      if (l.finished) f.push(`    finished: ${l.finished}`);
      if (l.after) f.push(`    after: [${l.after.join(', ')}]`);
      if (l.gate) f.push(`    gate: ${l.gate}`);
      if (l.apres) f.push(`    apres: ${JSON.stringify(l.apres)}`);
      if (l.tasks) f.push('    tasks:', ...l.tasks.map((t) => `      - { id: ${t}, title: Tâche ${t}, status: todo }`));
      return f.join('\n');
    })
    .join('\n');
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  const path = join(dir, '.cadence', 'raf.yaml');
  writeFileSync(path, `project: demo\nprefix: L\nlots:\n${body}\n`);
  return path;
}

/** Un dépôt git avec son plan. */
function repo(lots: L[], dir = tempDir()): string {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  planFile(lots, dir);
  return dir;
}

const cad = async (cwd: string, today: string, ...argv: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const home = tempDir();
  const code = await run(argv, { cwd, env: { RAF_TODAY: today, HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(`${today}T10:00:00Z`) });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

describe('revue L1018 — apres: qui nomme un lot inconnu', () => {
  it('l\'événement n\'est jamais passé : le lot n\'est ni prêt ni en tête, il reste bloqué et « à lancer après »', () => {
    const lots = Plan.load(planFile([{ id: 'L1' }, { id: 'L2', apres: 'L9' }])).lots();
    const byId = new Map(lots.map((l) => [l.id, l]));
    const l2 = lots[1]!;
    expect(apresState(l2, byId, TODAY)).toEqual({ passed: false });
    expect(headOf(l2, byId, TODAY)).toBeNull();
    const { ready, blocked } = nextUp(lots, TODAY);
    expect(ready.map((l) => l.id)).toEqual(['L1']);
    expect(blocked.map((l) => l.id)).toEqual(['L2']);
    expect(apresWaiting(lots, blocked, TODAY)).toEqual([{ lot: l2, text: 'L9' }]);
  });

  it('le même lot, une fois L9 au plan et clos, passe en tête (l\'inconnu ne vaut pas « clos »)', () => {
    const lots = Plan.load(planFile([{ id: 'L1' }, { id: 'L2', apres: 'L9' }, { id: 'L9', status: 'done', finished: '2026-12-01' }])).lots();
    expect(nextUp(lots, TODAY).ready.map((l) => l.id)).toEqual(['L2', 'L1']);
  });

  it('cadence suivant ne le tire jamais : seul lot prêt du projet, il n\'y a rien ; L9 clos, il est tiré', async () => {
    const p = tempDir();
    const dir = repo([{ id: 'L2', title: 'Après fin du banc', apres: 'L9' }], join(p, 'alpha'));
    const none = await cad(p, TODAY, 'suivant', '--json');
    expect(JSON.parse(none.out).next ?? null).toBeNull();
    planFile([{ id: 'L2', title: 'Après fin du banc', apres: 'L9' }, { id: 'L9', status: 'done', finished: '2026-12-01' }], dir);
    expect(JSON.parse((await cad(p, TODAY, 'suivant', '--json')).out).next).toMatchObject({ project: 'alpha', lot: 'L2', head: 'après L9 (clos le 2026-12-01)' });
  });
});

describe('revue L1018 — raf now : une ligne par cause d\'attente', () => {
  it('dépendance, apres: à venir (lot ouvert, date future, lot inconnu) et condition de tirage, chacun sur sa ligne', async () => {
    const dir = repo([
      { id: 'L1' },
      { id: 'B', status: 'doing' },
      { id: 'D', after: ['L1'] },
      { id: 'A', apres: 'B' },
      { id: 'T', apres: '2026-12-05' },
      { id: 'U', apres: 'L9' },
      { id: 'G', gate: '{ count: 3, spec: true }' },
    ]);
    const { out } = await cad(dir, TODAY, 'now');
    expect(out).toContain('  en attente de dépendances : D\n');
    expect(out).toContain('  à lancer après : A (B), T (2026-12-05), U (L9)\n');
    expect(out).toContain('  en attente de condition de tirage : G (0/3 lots spec: true faits)');
    expect(out).toMatch(/À suivre\n {2}L1 /);
  });

  it('la veille de la date : T « à lancer après » ; le jour même et B clos, plus de ligne : A et T sont à suivre, en tête', async () => {
    const dir = repo([{ id: 'L1' }, { id: 'B', status: 'done', finished: '2026-12-01' }, { id: 'A', apres: 'B' }, { id: 'T', apres: '2026-12-05' }]);
    const before = await cad(dir, '2026-12-04', 'now');
    expect(before.out).toContain('  à lancer après : T (2026-12-05)');
    expect(before.out).not.toContain('en attente de dépendances');
    const on = await cad(dir, '2026-12-05', 'now');
    expect(on.out).not.toContain('à lancer après');
    expect(on.out).not.toContain('en attente de dépendances');
    expect(on.out).toMatch(/À suivre\n {2}A [^\n]*\n {2}T [^\n]*\n {2}L1 /);
  });

  it('sans aucun lot bloqué, aucune ligne d\'attente', async () => {
    const { out } = await cad(repo([{ id: 'L1' }]), TODAY, 'now');
    expect(out).not.toMatch(/en attente|à lancer après/);
  });
});

describe('revue L1018 — lead tour : segment « attend » pour un apres: à venir', () => {
  it('condition de tirage et apres: à venir (lot ouvert, date future) : « attend G, A, T » ; la dépendance seule n\'y est pas', async () => {
    const p = tempDir();
    repo([{ id: 'L1' }, { id: 'B', status: 'doing' }, { id: 'D', after: ['L1'] }, { id: 'G', gate: '{ count: 3, spec: true }' }, { id: 'A', apres: 'B' }, { id: 'T', apres: '2026-12-05' }], join(p, 'alpha'));
    const r = await cad(p, TODAY, 'lead', 'tour');
    expect(r.out).toContain(' · attend G, A, T · ');
    expect(r.out).toContain('prochain L1 ');
    const json = JSON.parse((await cad(p, TODAY, 'lead', 'tour', '--json')).out) as { waiting?: string[] }[];
    expect(json[0]!.waiting).toEqual(['G', 'A', 'T']);
  });

  it('la veille : « attend T » ; le jour même (et B clos) : plus de segment « attend »', async () => {
    const p = tempDir();
    repo([{ id: 'L1' }, { id: 'B', status: 'done', finished: '2026-12-01' }, { id: 'A', apres: 'B' }, { id: 'T', apres: '2026-12-05' }], join(p, 'alpha'));
    expect((await cad(p, '2026-12-04', 'lead', 'tour')).out).toContain(' · attend T · ');
    const on = await cad(p, '2026-12-05', 'lead', 'tour');
    expect(on.out).not.toMatch(/ · attend /);
    expect(JSON.parse((await cad(p, '2026-12-05', 'lead', 'tour', '--json')).out)[0]).not.toHaveProperty('waiting');
  });
});

describe('revue L1018 — raf quickwins et session start respectent RAF_TODAY', () => {
  // Une date loin de l'horloge réelle : sans RAF_TODAY transmis à nextUp, le lot daté n'est jamais prêt.
  const lots: L[] = [{ id: 'L1', estimate: 0.1 }, { id: 'L2', estimate: 0.1, apres: '2030-01-10' }];

  it('raf quickwins : le lot apres: <date> n\'y est pas la veille, il y est (en tête) le jour même', async () => {
    const dir = repo(lots);
    const before = (await cad(dir, '2030-01-09', 'quickwins')).out;
    expect(before).toContain('L1  Lot L1');
    expect(before).not.toContain('L2');
    expect((await cad(dir, '2030-01-10', 'quickwins')).out).toMatch(/ {2}L2 {2}Lot L2[^\n]*\n {2}L1 {2}Lot L1/);
  });

  it('session start : la section Gains rapides suit RAF_TODAY', async () => {
    const dir = repo(lots);
    const wins = (out: string) => out.split('Gains rapides (raf quickwins)')[1]?.split('\n\n')[0] ?? '';
    expect(wins((await cad(dir, '2030-01-09', 'session', 'start')).out)).not.toContain('L2');
    expect(wins((await cad(dir, '2030-01-10', 'session', 'start')).out)).toMatch(/L2 {2}Lot L2[\s\S]*L1 {2}Lot L1/);
  });
});

describe('revue L1018 — raf apres refuse', () => {
  const rafIn = async (path: string, ...argv: string[]) => {
    const err: string[] = [];
    const code = await run(argv, { cwd: tempDir(), env: { RAF_TODAY: TODAY, RAF_FILE: path, CADENCE_HOME: tempDir() }, out: () => {}, err: (l) => err.push(l), now: () => new Date(`${TODAY}T10:00:00Z`) });
    return { code, err: err.join('\n') };
  };

  it.each([
    ['une date inexistante', ['L2', '2026-02-30'], 'date inexistante : 2026-02-30'],
    ['le lot lui-même', ['L2', 'L2'], 'L2 ne peut pas attendre sa propre clôture'],
    ['une sous-tâche', ['L2/T1', 'L1'], 'apres se pose sur un lot, pas une sous-tâche : L2/T1'],
  ])('%s, sans toucher au plan', async (_n, args, message) => {
    const path = planFile([{ id: 'L1' }, { id: 'L2', tasks: ['T1'] }]);
    const before = readFileSync(path, 'utf8');
    const r = await rafIn(path, 'apres', ...args);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(message);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('une date qui existe est acceptée (l\'autre côté de la garde)', async () => {
    const path = planFile([{ id: 'L1' }, { id: 'L2' }]);
    expect((await rafIn(path, 'apres', 'L2', '2028-02-29')).code).toBe(0);
    expect(readFileSync(path, 'utf8')).toContain('apres: 2028-02-29');
  });
});
