import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { leadTourEntries } from '../src/lead/lead.js';
import { tousLesLots } from '../src/lead/suivant.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1107 : le moteur des lots du dossier parent importait dist/plan-config.js, dist/tirage.js… pour avoir le 2e lot quand le 1er est pris ; la 3.1.0
// les a rangés dans plan/, porte/, lead/ et le moteur a fait des TROU toute la matinée du 08-12 avec ~170 lots prêts. `cadence suivant --tous`
// rend tous les lots tirables, dans l'ordre et avec les filtres du tirage, en JSON stable : un script hors du paquet n'a plus à importer dist/.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-12-16T10:00:00Z');
const TODAY = '2026-12-16';

async function cad(dir: string, env: Record<string, string>, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: TODAY, HOME: home, ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

interface L { title: string; doing?: true; valide?: true; uses?: string[] }

/** Un projet git `name` sous `parent`, avec ses lots (doing, validé par l'humain : en tête, ressources) ; rend son dossier. */
async function project(parent: string, name: string, lots: L[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, {}, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const l of lots) {
    const id = plan.add(l.title, TODAY, { estimate: 1 });
    if (l.doing) plan.setStatus(id, 'doing', TODAY);
    if (l.valide) plan.note(id, 'VALIDÉE par Sylvain', TODAY);
    if (l.uses) plan.setUses(id, l.uses);
  }
  plan.save();
  return dir;
}

const parentWith = (yaml?: string): string => {
  const p = tempDir();
  if (yaml) writeFileSync(join(p, 'cadence.yaml'), yaml);
  return p;
};

type Lot = { rang: number; project: string; lot: string; title: string; kind: string; dir: string; head?: string; beside?: string[]; uses?: string[] };
type T = { version: number; lots: Lot[]; reason?: string; slots: { free: number; cap: number }; skipped: { project: string; reason: string }[]; waiting: { project: string; lot: string; reason: string }[]; order: { project: string; dir: string }[]; illisibles?: string[] };

const ENV = { CADENCE_MAX_SESSIONS: '3' };
const tous = async (p: string, ...extra: string[]): Promise<{ code: number; t: T }> => {
  const r = await cad(p, ENV, 'suivant', '--tous', '--json', ...extra);
  return { code: r.code, t: JSON.parse(r.out) as T };
};
const suivant = async (p: string) => JSON.parse((await cad(p, ENV, 'suivant', '--json')).out) as { next: Omit<Lot, 'rang'> | null };
const ids = (t: T) => t.lots.map((l) => `${l.project}:${l.lot}`);

describe('L1107 — cadence suivant --tous', () => {
  it('R1 — l\'ordre du tirage : en cours à reprendre, puis en tête, puis les neufs projet par projet ; le premier est le next de cadence suivant', async () => {
    const p = parentWith('priority:\n  - beta\n  - alpha\n');
    await project(p, 'alpha', [{ title: 'Alpha un' }, { title: 'Alpha validé', valide: true }, { title: 'Alpha commencé', doing: true }]);
    await project(p, 'beta', [{ title: 'Beta un' }, { title: 'Beta deux' }]);
    const { code, t } = await tous(p);
    expect(code).toBe(0);
    expect(ids(t)).toEqual(['alpha:L3', 'alpha:L2', 'beta:L1', 'beta:L2', 'alpha:L1']);
    expect(t.lots.map((l) => l.rang)).toEqual([1, 2, 3, 4, 5]);
    expect(t.lots[0]).toMatchObject({ kind: 'en cours' });
    expect(t.lots[1]).toMatchObject({ kind: 'neuf', head: expect.stringContaining('validé par l\'humain') });
    // le lot en tête n'est pas rendu une seconde fois parmi les neufs
    expect(ids(t).filter((x) => x === 'alpha:L2')).toHaveLength(1);
    const { next } = await suivant(p);
    const { rang: _rang, ...premier } = t.lots[0]!;
    expect(next).toEqual(premier);
  });

  it('R2 — le 2e lot est celui que cadence suivant rend quand le 1er est pris (écarté du tirage)', async () => {
    const p = parentWith('priority:\n  - alpha\n  - beta\n');
    const alpha = await project(p, 'alpha', [{ title: 'Premier' }, { title: 'Second' }]);
    await project(p, 'beta', [{ title: 'Beta' }]);
    const avant = (await tous(p)).t;
    expect(ids(avant)).toEqual(['alpha:L1', 'alpha:L2', 'beta:L1']);
    writeFileSync(join(alpha, 'cadence.yaml'), 'porte:\n  continue:\n    exclude: [L1]\n');
    const { next } = await suivant(p);
    expect(`${next!.project}:${next!.lot}`).toBe(ids(avant)[1]);
    expect(ids((await tous(p)).t)).toEqual(['alpha:L2', 'beta:L1']);
  });

  it('R3 — les filtres du tirage : « à décider », porte.continue.exclude, dépôt plein de runs vivants (L1096 : deux, moteur.parDepot)', async () => {
    const p = parentWith('priority:\n  - alpha\n  - proj\n');
    const alpha = await project(p, 'alpha', [{ title: 'Lot exclu' }, { title: 'Choix à décider avec Sylvain' }, { title: 'Lot tirable' }]);
    writeFileSync(join(alpha, 'cadence.yaml'), 'porte:\n  continue:\n    exclude: [L1]\n');
    await project(p, 'proj', [{ title: 'Lot du dépôt tenu' }, { title: 'Autre lot du dépôt tenu' }]);
    writeRun(home, p, 'r1', { lot: 'L1' });
    writeRun(home, p, 'r2', { lot: 'L9' });
    const { t } = await tous(p);
    expect(ids(t)).toEqual(['alpha:L3']);
    expect(t.skipped).toEqual([{ project: 'proj', reason: 'dépôt tenu : cadence run r1 (L1) vivant, cadence run r2 (L9) vivant (2 runs au plus par dépôt)', plein: true }]);
  });

  it('R4 — un lot todo qui a déjà des commits (rendu, en revue) n\'est pas tirable : dit dans waiting', async () => {
    const p = parentWith();
    const alpha = await project(p, 'alpha', [{ title: 'Déjà fait' }, { title: 'Neuf' }]);
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'feat(L1): le travail'], { cwd: alpha });
    const { t } = await tous(p);
    expect(ids(t)).toEqual(['alpha:L2']);
    expect(t.waiting.map((w) => `${w.project}:${w.lot}`)).toEqual(['alpha:L1']);
  });

  it('R5 — --project : seuls les lots de ce projet, rangés de 1 ; un projet sans lot tirable : code 1 et la raison', async () => {
    const p = parentWith();
    await project(p, 'alpha', [{ title: 'A1' }]);
    await project(p, 'beta', [{ title: 'B1' }, { title: 'B2' }]);
    const { code, t } = await tous(p, '--project', 'beta');
    expect(code).toBe(0);
    expect(t.lots.map((l) => [l.rang, `${l.project}:${l.lot}`])).toEqual([[1, 'beta:L1'], [2, 'beta:L2']]);
    expect(t.skipped).toEqual([]);
    const inconnu = await tous(p, '--project', 'gamma');
    expect(inconnu.code).toBe(1);
    expect(inconnu.t.lots).toEqual([]);
    expect(inconnu.t.reason).toBe('projet inconnu du tour : gamma');
  });

  it('R5 — --project d\'un projet sauté ou sans lot tirable : la raison vraie, pas « aucun lot tirable » pour un dépôt tenu', async () => {
    const p = parentWith();
    await project(p, 'alpha', [{ title: 'A1' }]);
    await project(p, 'proj', [{ title: 'P1' }]);
    await project(p, 'zeta', []);
    writeRun(home, p, 'r1', { lot: 'L1' });
    writeRun(home, p, 'r2', { lot: 'L9' }); // L1096 : deux runs remplissent le dépôt
    const tenu = await tous(p, '--project', 'proj');
    expect(tenu.code).toBe(1);
    expect(tenu.t.reason).toBe('proj sauté : dépôt tenu : cadence run r1 (L1) vivant, cadence run r2 (L9) vivant (2 runs au plus par dépôt)');
    expect(tenu.t.skipped.map((k) => k.project)).toEqual(['proj']);
    expect((await tous(p, '--project', 'zeta')).t.reason).toBe('aucun lot tirable du projet zeta');
  });

  it('B1 — deux projets aux mêmes ids (L1, L2) : chacun garde ses lots, aucun doublon confondu entre projets', async () => {
    const p = parentWith('priority:\n  - alpha\n  - beta\n');
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2 validé', valide: true }]);
    await project(p, 'beta', [{ title: 'B1' }, { title: 'B2' }]);
    const { t } = await tous(p);
    // alpha:L2 en tête ne fait pas disparaître beta:L2 (même id, autre projet)
    expect(ids(t)).toEqual(['alpha:L2', 'alpha:L1', 'beta:L1', 'beta:L2']);
  });

  it('B1 — deux projets homonymes sous des dossiers différents (--depth 2) : leurs lots restent distincts, chacun avec son dossier', async () => {
    const p = parentWith();
    const a = await project(join(p, 'g1'), 'app', [{ title: 'App g1' }]);
    const b = await project(join(p, 'g2'), 'app', [{ title: 'App g2' }]);
    const r = await cad(p, ENV, 'suivant', '--tous', '--json', '--depth', '2');
    const t = JSON.parse(r.out) as T;
    expect(t.lots.map((l) => [l.lot, l.dir]).sort()).toEqual([['L1', a], ['L1', b]].sort());
  });

  it('B2 — donnée périmée : le tour lu avant qu\'un lot passe done ne le rend pas (le plan relu décide)', async () => {
    const p = parentWith();
    const alpha = await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    const entries = leadTourEntries(p, TODAY);
    const plan = Plan.load(join(alpha, '.cadence/raf.yaml'));
    plan.setStatus('L1', 'doing', TODAY);
    plan.setStatus('L1', 'done', TODAY, { force: true });
    plan.save();
    const t = tousLesLots(p, TODAY, { cap: 3, env: { HOME: home, CADENCE_HOME: home }, now: T0, entries });
    expect(t.lots.map((l) => l.lot)).toEqual(['L2']);
  });

  it('B3 — lecture seule : deux appels à la suite rendent la même liste et ne touchent ni au plan ni au dépôt', async () => {
    const p = parentWith();
    const alpha = await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    const planAvant = readFileSync(join(alpha, '.cadence/raf.yaml'), 'utf8');
    const un = await cad(p, ENV, 'suivant', '--tous', '--json');
    const deux = await cad(p, ENV, 'suivant', '--tous', '--json');
    expect(deux.out).toBe(un.out);
    expect(readFileSync(join(alpha, '.cadence/raf.yaml'), 'utf8')).toBe(planAvant);
  });

  it('B4 — deux lots qui prennent la même ressource libre sont listés tous deux, chacun avec ses ressources (au script de n\'en lancer qu\'un)', async () => {
    const p = parentWith();
    await project(p, 'alpha', [{ title: 'Banc 1', uses: ['banc'] }, { title: 'Banc 2', uses: ['banc'] }, { title: 'Libre' }]);
    const { t } = await tous(p);
    expect(t.lots.map((l) => [l.lot, l.uses])).toEqual([['L1', ['banc']], ['L2', ['banc']], ['L3', undefined]]);
    const texte = (await cad(p, ENV, 'suivant', '--tous')).out.split('\n');
    expect(texte[0]).toBe('1. alpha:L1 · Banc 1 · neuf · ressources banc');
  });

  it('S1 — forme JSON stable : version 1, clés fixes, lot rangé ; créneaux pleins : liste vide, code 1, la raison', async () => {
    const p = parentWith();
    await project(p, 'alpha', [{ title: 'A1' }]);
    const { t } = await tous(p);
    expect(Object.keys(t)).toEqual(['version', 'lots', 'slots', 'skipped', 'waiting', 'order']);
    expect(t.version).toBe(1);
    expect(Object.keys(t.lots[0]!)).toEqual(['rang', 'project', 'lot', 'title', 'kind', 'dir']);
    writeRun(home, p, 'r1');
    const plein = await cad(p, { CADENCE_MAX_SESSIONS: '1' }, 'suivant', '--tous', '--json');
    expect(plein.code).toBe(1);
    const tp = JSON.parse(plein.out) as T;
    expect(tp.lots).toEqual([]);
    expect(tp.reason).toBe('créneaux pleins, 0 libre sur 1');
    expect(Object.keys(tp)).toEqual(['version', 'lots', 'reason', 'slots', 'skipped', 'waiting', 'order']);
  });

  it('S2 — texte : une ligne par lot, rang d\'abord ; rien : la raison', async () => {
    const p = parentWith();
    await project(p, 'alpha', [{ title: 'A1' }, { title: 'A2' }]);
    const r = await cad(p, ENV, 'suivant', '--tous');
    expect(r.code).toBe(0);
    expect(r.out.split('\n').slice(0, 3)).toEqual(['1. alpha:L1 · A1 · neuf', '2. alpha:L2 · A2 · neuf', 'créneaux libres 3 sur 3']);
    const vide = parentWith();
    await project(vide, 'zeta', []);
    const rien = await cad(vide, ENV, 'suivant', '--tous');
    expect(rien.code).toBe(1);
    expect(rien.out.split('\n')[0]).toBe('rien : aucun lot tirable aux ressources libres');
  });

  it('U1 — usage : --project sans --tous est refusé (code 2), comme un --project vide', async () => {
    const p = parentWith();
    await project(p, 'alpha', [{ title: 'A1' }]);
    const r = await cad(p, ENV, 'suivant', '--project', 'alpha');
    expect(r.code).toBe(2);
    expect(r.err).toContain('--project ne va qu\'avec --tous');
    expect((await cad(p, ENV, 'suivant', '--tous', '--project', ' ')).code).toBe(2);
  });

  it('M1 — une machine de la clé moteur: à l\'état illisible : aucun lot en cours proposé, les neufs restent, la machine est nommée', async () => {
    const p = parentWith([
      'moteur:', '  machines:',
      '    - id: big', "      lancer: 'true'", '      etat: registre',
      '    - id: dark', "      lancer: 'true'", "      etat: 'cat absent.json'",
    ].join('\n') + '\n');
    await project(p, 'alpha', [{ title: 'Peut-être ailleurs', doing: true }, { title: 'Neuf' }]);
    const { t } = await tous(p);
    expect(ids(t)).toEqual(['alpha:L2']);
    expect(t.illisibles).toHaveLength(1);
    expect(t.waiting.map((w) => w.lot)).toContain('L1');
  });
});
