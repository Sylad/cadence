import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { nextUp } from '../src/plan/audit.js';
import { check } from '../src/plan/check.js';
import { humanValidated } from '../src/plan/apres.js';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { tempDir } from './helpers.js';

// L1018 : un lot « à lancer dès <événement> » ne s'oublie plus. Vécu le 02-12 : L888, maquette validée par Sylvain le 26-11, « à lancer dès la fin
// du banc complet », est resté 6 jours en todo. Note de Sylvain (02-12 16 h 46) : le lot validé par l'humain, ou dont l'événement apres: est passé,
// PASSE EN TÊTE des tirables (lead tour, lead release, --continue / cadence suivant) — pas seulement signalé.

const TODAY = '2026-12-02';

type L = { id: string; status?: string; quickwin?: boolean; finished?: string; apres?: string; notes?: { date: string; text: string }[]; title?: string };

/** Plan écrit à la main (apres: et les notes datées), dans un fichier jetable. */
function planFile(lots: L[], dir = tempDir()): string {
  const body = lots
    .map((l) => {
      const f = [`  - id: ${l.id}`, `    title: ${JSON.stringify(l.title ?? `Lot ${l.id}`)}`, `    status: ${l.status ?? 'todo'}`, '    estimate: 1', '    created: 2026-11-20'];
      if (l.quickwin) f.push('    quickwin: true');
      if (l.finished) f.push(`    finished: ${l.finished}`);
      if (l.apres) f.push(`    apres: ${JSON.stringify(l.apres)}`);
      if (l.notes) f.push('    notes:', ...l.notes.map((n) => `      - { date: ${n.date}, text: ${JSON.stringify(n.text)} }`));
      return f.join('\n');
    })
    .join('\n');
  const path = join(dir, '.cadence', 'raf.yaml');
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  writeFileSync(path, `project: demo\nprefix: L\nlots:\n${body}\n`);
  return path;
}

const lotsOf = (lots: L[]) => Plan.load(planFile(lots)).lots();
const readyIds = (lots: L[], today = TODAY) => nextUp(lotsOf(lots), today).ready.map((l) => l.id);
const validated = (date = '2026-11-26') => [{ date, text: '26-11 11 h 26 : maquette A VALIDÉE par Sylvain (« Validée, code-la »)' }];

describe('L1018 — nextUp : le lot validé ou dont l\'événement est passé passe en tête', () => {
  it('un lot validé par l\'humain (note) passe devant les lots plus haut au plan et les gains rapides', () => {
    expect(readyIds([{ id: 'L1' }, { id: 'L2', quickwin: true }, { id: 'L3', notes: validated() }])).toEqual(['L3', 'L2', 'L1']);
  });

  it('apres: <lot> : pas tirable tant que le lot est ouvert, en tête une fois clos', () => {
    const open = [{ id: 'L1' }, { id: 'B', status: 'doing' }, { id: 'L3', apres: 'B' }];
    expect(readyIds(open)).toEqual(['L1']);
    expect(nextUp(lotsOf(open), TODAY).blocked.map((l) => l.id)).toEqual(['L3']);
    expect(readyIds([{ id: 'L1', quickwin: true }, { id: 'B', status: 'done', finished: '2026-12-01' }, { id: 'L3', apres: 'B' }])).toEqual(['L3', 'L1']);
  });

  it('apres: <date> : pas tirable avant le jour, en tête à partir du jour', () => {
    const lots = [{ id: 'L1' }, { id: 'L2', apres: '2026-12-05' }];
    expect(readyIds(lots, '2026-12-04')).toEqual(['L1']);
    expect(readyIds(lots, '2026-12-05')).toEqual(['L2', 'L1']);
  });

  it('deux lots en tête : le plus ancien d\'abord', () => {
    expect(readyIds([{ id: 'L1' }, { id: 'L2', notes: validated('2026-11-30') }, { id: 'L3', notes: validated('2026-11-26') }])).toEqual(['L3', 'L2', 'L1']);
  });

  it('validé mais apres: non passé : attend son événement (L888 : validé le 26-11, « à lancer dès la fin du banc complet »)', () => {
    const lots: L[] = [{ id: 'L1' }, { id: 'BANC', status: 'doing' }, { id: 'L888', notes: validated(), apres: 'BANC' }];
    expect(readyIds(lots)).toEqual(['L1']);
    lots[1] = { id: 'BANC', status: 'done', finished: '2026-11-27' };
    expect(readyIds(lots)).toEqual(['L888', 'L1']);
  });

  it('ne valent pas validation humaine : le titre, une validation d\'agent, une négation', () => {
    expect(humanValidated({ notes: [{ date: '2026-11-26', text: "maquette validée par l'ux-reviewer en mode maquette" }] })).toBeUndefined();
    expect(humanValidated({ notes: [{ date: '2026-11-26', text: 'spec validée par le lead' }] })).toBeUndefined();
    expect(humanValidated({ notes: [{ date: '2026-11-26', text: 'maquette pas validée par Sylvain' }] })).toBeUndefined();
    expect(humanValidated({ notes: [{ date: '2026-11-26', text: 'maquette non validée par Sylvain' }] })).toBeUndefined();
    expect(humanValidated({ notes: [{ date: '2026-11-26', text: 'idée validée par Sylvain le 28-10' }] })).toBe('2026-11-26');
    expect(readyIds([{ id: 'L1' }, { id: 'L2', title: "Maquette d'abord, validée par Sylvain avant le code" }])).toEqual(['L1', 'L2']);
  });
});

describe('L1018 — clé apres: au plan', () => {
  it('check : un apres: qui ne nomme ni un lot ni une date est signalé ; une valeur non textuelle est un champ invalide', () => {
    const plan = Plan.load(planFile([{ id: 'L1', apres: 'fin du banc complet' }]));
    expect(check(plan.lots(), { orphans: [], unknown: [], byLot: new Map() } as never, TODAY).map((i) => i.message)).toContain('L1 est à lancer après fin du banc complet, ni lot du plan ni date AAAA-MM-JJ');
    const dir = tempDir();
    const path = planFile([{ id: 'L1' }], dir);
    writeFileSync(path, readFileSync(path, 'utf8').replace('    estimate: 1', '    estimate: 1\n    apres: [L2]'));
    expect(Plan.load(path).lots()[0]!.problems).toContain('apres : un id de lot du plan ou une date AAAA-MM-JJ attendu');
    expect(nextUp(Plan.load(path).lots(), TODAY).ready).toEqual([]);
  });

  it('raf apres pose, remplace et retire la clé ; refuse un lot inconnu ; raf show et list --json la disent', async () => {
    const dir = tempDir();
    const path = planFile([{ id: 'L1' }, { id: 'L2' }], dir);
    const raf = async (...argv: string[]) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await run(argv, { cwd: dir, env: { RAF_TODAY: TODAY, RAF_FILE: path, CADENCE_HOME: tempDir() }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(`${TODAY}T10:00:00Z`) });
      return { code, out: out.join('\n'), err: err.join('\n') };
    };
    expect((await raf('apres', 'L2', 'L1')).code).toBe(0);
    expect(readFileSync(path, 'utf8')).toMatch(/id: L2[\s\S]*estimate: 1\n {4}apres: L1\n/);
    expect((await raf('show', 'L2')).out).toContain('apres : L1');
    expect((JSON.parse((await raf('list', '--json')).out) as { id: string; apres?: string }[]).find((l) => l.id === 'L2')?.apres).toBe('L1');
    expect((await raf('apres', 'L2', '2026-12-05')).code).toBe(0);
    expect(readFileSync(path, 'utf8')).toContain('apres: 2026-12-05');
    const bad = await raf('apres', 'L2', 'L9');
    expect(bad.code).not.toBe(0);
    expect(bad.err).toContain("L9 n'est ni un lot du plan ni une date AAAA-MM-JJ");
    expect((await raf('apres', 'L2', '--clear')).code).toBe(0);
    expect(readFileSync(path, 'utf8')).not.toContain('apres:');
  });
});

describe('L1018 — lead tour, lead release et cadence suivant tirent le lot en tête', () => {
  let home: string;
  beforeEach(() => {
    home = tempDir();
  });

  const cad = async (cwd: string, ...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(argv, { cwd, env: { RAF_TODAY: TODAY, HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(`${TODAY}T10:00:00Z`) });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };

  /** Un projet git `name` sous `parent`, avec son plan écrit à la main. */
  const project = (parent: string, name: string, lots: L[]): string => {
    const dir = join(parent, name);
    mkdirSync(dir, { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
    planFile(lots, dir);
    return dir;
  };

  it('lead tour : prochain = le lot validé, ligne « tirables » en tête, ⚠ quand il attend plus d\'un jour', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), 'priority:\n  - cadence\n');
    project(p, 'cadence', [{ id: 'L1', title: 'Lot ordinaire' }, { id: 'L888', title: 'Panneau cadence', notes: validated(), apres: 'BANC' }, { id: 'BANC', status: 'done', finished: '2026-11-26' }]);
    const r = await cad(p, 'lead', 'tour');
    expect(r.out).toContain("prochain L888 Panneau cadence (en tête : validé par l'humain le 2026-11-26, après BANC (clos le 2026-11-26))");
    expect(r.out).toContain('tirables, ressources libres : cadence:L888 Panneau cadence · cadence:L1 Lot ordinaire');
    expect(r.out).toContain("⚠ cadence · L888 en tête des tirables, attend depuis 6 j (validé par l'humain le 2026-11-26, après BANC (clos le 2026-11-26)) : Panneau cadence");
    expect(r.out).toContain("prochain dans l'ordre : cadence:L888 Panneau cadence (en tête : ");
    const json = JSON.parse((await cad(p, 'lead', 'tour', '--json')).out) as { head?: { id: string; days: number; since: string }[] }[];
    expect(json[0]!.head).toEqual([{ id: 'L888', title: 'Panneau cadence', why: "validé par l'humain le 2026-11-26, après BANC (clos le 2026-11-26)", since: '2026-11-26', days: 6 }]);
  });

  it('lead tour : un lot en tête depuis la veille n\'a pas de ⚠ (la mesure : pas plus d\'un jour)', async () => {
    const p = tempDir();
    project(p, 'alpha', [{ id: 'L1' }, { id: 'L2', notes: validated('2026-12-01') }]);
    const r = await cad(p, 'lead', 'tour');
    expect(r.out).toContain('prochain L2 Lot L2 (en tête : ');
    expect(r.out).not.toContain('en tête des tirables, attend');
  });

  it('lead release : la ligne des tirables met le lot en tête, et le ⚠ le dit dans le créneau rendu', async () => {
    const p = tempDir();
    project(p, 'alpha', [{ id: 'L1' }, { id: 'L2', notes: validated() }]);
    const r = await cad(p, 'lead', 'release', 'session-x');
    expect(r.out).toContain('tirables, ressources libres : alpha:L2 Lot L2 · alpha:L1 Lot L1');
    expect(r.out).toContain('⚠ alpha · L2 en tête des tirables, attend depuis 6 j');
  });

  it('cadence suivant : le lot en tête d\'un projet moins prioritaire passe avant le lot ordinaire du premier', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), 'priority:\n  - alpha\n  - beta\n');
    project(p, 'alpha', [{ id: 'L1', title: 'Lot alpha' }]);
    project(p, 'beta', [{ id: 'L1', title: 'Lot beta' }, { id: 'L2', title: 'Lot validé', notes: validated() }]);
    const r = await cad(p, 'suivant', '--json');
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).next).toMatchObject({ project: 'beta', lot: 'L2', kind: 'neuf', head: "validé par l'humain le 2026-11-26" });
    expect((await cad(p, 'suivant')).out).toMatch(/^beta:L2 · Lot validé · neuf, en tête : validé par l'humain le 2026-11-26 · créneaux libres/);
  });

  it('un lot validé mais « à décider » n\'est ni tiré ni signalé', async () => {
    const p = tempDir();
    project(p, 'alpha', [{ id: 'L1' }, { id: 'L2', notes: [...validated(), { date: '2026-11-27', text: 'reste à décider avec Sylvain' }] }]);
    const r = await cad(p, 'lead', 'tour');
    expect(r.out).toContain('tirables, ressources libres : alpha:L1 Lot L1');
    expect(r.out).not.toContain('en tête des tirables, attend');
  });
});
