import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { tempDir } from './helpers.js';

// L1020 : cadence suivant ne voyait pas les runs lancés sur une autre machine. Le 02-12 à 16 h 55 il proposait « L1015 en cours sans run
// ni commit : à reprendre » alors que L1015 tournait sur une machine distante depuis 16 h 49. Les machines de la clé moteur: disent leurs
// runs (commande etat) ; mesure : aucun lot distant proposé à reprendre.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const T0 = new Date('2026-12-02T16:55:00Z');

async function cad(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const env = { RAF_TODAY: '2026-12-02', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3' };
  const code = await run(argv, { cwd: dir, env, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un projet git sous `parent` ; ses lots `doing` sont démarrés au plan, sans run local ni commit. */
async function project(parent: string, name: string, lots: { title: string; doing?: true }[]): Promise<void> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const l of lots) {
    const id = plan.add(l.title, '2026-12-02', { estimate: 1 });
    if (l.doing) plan.setStatus(id, 'doing', '2026-12-02');
  }
  plan.save();
}

/** Un parent dont la machine distante `dark` dit ses runs par `cat etat-dark.json` ; la machine locale lit le registre. */
function parent(etat: unknown, priority = ['alpha', 'beta']): string {
  const p = tempDir();
  if (etat !== undefined) writeFileSync(join(p, 'etat-dark.json'), typeof etat === 'string' ? etat : JSON.stringify(etat));
  writeFileSync(join(p, 'cadence.yaml'), [
    'priority:', ...priority.map((x) => `  - ${x}`),
    'moteur:', '  machines:',
    '    - id: big', "      lancer: 'true'", '      etat: registre',
    '    - id: dark', "      lancer: 'true'", "      etat: 'cat etat-dark.json'",
  ].join('\n') + '\n');
  return p;
}

type S = { next: { project: string; lot: string; kind: string } | null; skipped: { project: string; reason: string }[]; waiting: { project: string; lot: string; reason: string }[]; illisibles?: string[] };
const suivant = async (p: string): Promise<{ code: number; s: S }> => {
  const r = await cad(p, 'suivant', '--json');
  return { code: r.code, s: JSON.parse(r.out) as S };
};

describe('L1020 — cadence suivant voit les runs des autres machines', () => {
  // L1096 : le run distant ne tient plus son dépôt (il compte au plafond moteur.parDepot) ; son lot n'est toujours pas repris, et c'est dit
  it('R1 — un lot en cours qui tourne sur une machine distante n\'est pas proposé à reprendre : dit « tourne », le dépôt libre passe d\'abord', async () => {
    const p = parent([{ id: '20261202-1649-ab12', projet: 'alpha', lot: 'L1' }]);
    await project(p, 'alpha', [{ title: 'Lot distant', doing: true }, { title: 'Autre lot' }]);
    await project(p, 'beta', [{ title: 'Lot beta' }]);
    const { code, s } = await suivant(p);
    expect(code).toBe(0);
    expect(s.next).toMatchObject({ project: 'beta', lot: 'L1', kind: 'neuf' });
    expect(s.skipped).toEqual([]);
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: 'L1 tourne : run L1 en cours sur dark (20261202-1649-ab12)' }]);
    const texte = (await cad(p, 'suivant')).out.split('\n');
    expect(texte[0]).toBe('beta:L1 · Lot beta · neuf · créneaux libres 3 sur 3');
    expect(texte).toContain('  pas à relancer alpha:L1 tourne : run L1 en cours sur dark (20261202-1649-ab12)');
  });

  it('R1 — témoin : sans le run distant, le même lot est proposé à reprendre', async () => {
    const p = parent([]);
    await project(p, 'alpha', [{ title: 'Lot distant', doing: true }]);
    await project(p, 'beta', [{ title: 'Lot beta' }]);
    expect((await suivant(p)).s.next).toMatchObject({ project: 'alpha', lot: 'L1', kind: 'en cours' });
  });

  it('R2 — un run distant fini : son lot attend d\'être récupéré, il n\'est ni repris ni tiré', async () => {
    const p = parent({ runs: [{ run: 'r9', projet: 'alpha', lot: 'L1', fini: true }] });
    await project(p, 'alpha', [{ title: 'Lot fini ailleurs', doing: true }, { title: 'Lot neuf alpha' }]);
    const { s } = await suivant(p);
    expect(s.next).toMatchObject({ project: 'alpha', lot: 'L2', kind: 'neuf' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: 'L1 : run L1 fini sur dark (r9), à récupérer et intégrer' }]);
  });

  it('R3 — une machine à l\'état illisible : aucun lot en cours proposé à reprendre, les lots neufs restent tirables', async () => {
    const p = parent(undefined); // cat d'un fichier absent : code 1
    await project(p, 'alpha', [{ title: 'Lot peut-être ailleurs', doing: true }]);
    await project(p, 'beta', [{ title: 'Lot beta' }]);
    const { s } = await suivant(p);
    expect(s.next).toMatchObject({ project: 'beta', lot: 'L1', kind: 'neuf' });
    expect(s.illisibles).toHaveLength(1);
    expect(s.illisibles![0]).toMatch(/^dark : état en échec \(code 1\)/);
    expect(s.waiting[0]).toMatchObject({ project: 'alpha', lot: 'L1' });
    expect(s.waiting[0]!.reason).toContain('peut tourner sur une machine à l\'état illisible');
    const texte = (await cad(p, 'suivant')).out;
    expect(texte).toMatch(/\n {2}machine dark : état en échec \(code 1\).* : aucun lot en cours proposé à reprendre/);
  });

  // L1096 : pendant la grâce, le lot lancé compte au plafond de son dépôt et n'est pas repris (avant : il tenait le dépôt)
  it('R4 — un lot que le moteur vient de lancer (grâce) tourne : pas repris ; après, son run est fini et il n\'est pas repris', async () => {
    const p = parent([]);
    await project(p, 'alpha', [{ title: 'Lot lancé', doing: true }, { title: 'Autre' }]);
    await project(p, 'beta', [{ title: 'Lot beta' }]);
    mkdirSync(join(home, 'moteur'), { recursive: true });
    const etat = (a: string) => writeFileSync(join(home, 'moteur', 'etat.json'), JSON.stringify({ lances: [{ projet: 'alpha', lot: 'L1', machine: 'dark', a }] }));
    etat('2026-12-02T16:54:00.000Z');
    let { s } = await suivant(p);
    expect(s.skipped).toEqual([]);
    expect(s.next).toMatchObject({ project: 'beta', lot: 'L1', kind: 'neuf' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: 'L1 tourne : L1 lancé sur dark à 16:54 UTC' }]);
    etat('2026-12-02T16:49:00.000Z');
    ({ s } = await suivant(p));
    expect(s.next).toMatchObject({ project: 'alpha', lot: 'L2', kind: 'neuf' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: 'L1 : lancé sur dark à 16:49 UTC par le moteur, run fini, à récupérer et intégrer' }]);
  });

  it('R5 — sans clé moteur: rien ne change (aucune commande jouée)', async () => {
    const p = tempDir();
    await project(p, 'alpha', [{ title: 'Lot commencé', doing: true }]);
    const { s } = await suivant(p);
    expect(s.next).toMatchObject({ project: 'alpha', lot: 'L1', kind: 'en cours' });
    expect(s.illisibles).toBeUndefined();
  });
});
