import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Plan } from '../src/plan/plan.js';
import { garderRunsVus, lireRunsVus } from '../src/lead/finis-vus.js';
import { tourRow } from '../src/lead/lead.js';
import { reap } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';
import { commit, git, project, runState, suivant } from './suivant-en-revue-commun-l1094.js';

// Seconde revue de L1094 (second avis) : ce qui se passe ENTRE deux lectures de `cadence suivant`. `unreviewedByLot` est joué entre la lecture de
// HEAD et celle des branches : le test y glisse le geste du lead (intégrer la branche) ; `lastRunByLot` est compté.
const entre: { geste: (() => void) | null; lectures: string[]; avantLecture: ((f: string) => void) | null } = { geste: null, lectures: [], avantLecture: null };

vi.mock('node:fs', async (original) => {
  const vrai = await original<typeof import('node:fs')>();
  const readFileSync = ((...a: Parameters<typeof vrai.readFileSync>) => {
    const geste = entre.avantLecture;
    if (geste && String(a[0]).includes('runs-vus')) {
      entre.avantLecture = null;
      geste(String(a[0]));
    }
    return vrai.readFileSync(...a);
  }) as typeof vrai.readFileSync;
  return { ...vrai, readFileSync, default: { ...vrai, readFileSync } };
});

vi.mock('../src/plan/audit.js', async (original) => {
  const vrai = await original<typeof import('../src/plan/audit.js')>();
  return {
    ...vrai,
    unreviewedByLot: (...a: Parameters<typeof vrai.unreviewedByLot>) => {
      const geste = entre.geste;
      entre.geste = null;
      geste?.();
      return vrai.unreviewedByLot(...a);
    },
  };
});
vi.mock('../src/perf/perf-runs.js', async (original) => {
  const vrai = await original<typeof import('../src/perf/perf-runs.js')>();
  return { ...vrai, lastRunByLot: (repo: string) => { entre.lectures.push(repo); return vrai.lastRunByLot(repo); } };
});

beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
  entre.geste = null;
  entre.lectures = [];
  entre.avantLecture = null;
});
afterEach(reap);

describe('seconde revue L1094 (second avis) — la branche intégrée entre les deux lectures de git', () => {
  it('le commit, absent du HEAD lu d\'abord, n\'est pas exclu de la lecture des branches : le lot reste retenu', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot rendu ailleurs', 'Lot neuf']);
    git(alpha, 'checkout', '-q', '-b', 'dark-blue/L1');
    commit(alpha, 'feat(L1): le travail');
    git(alpha, 'checkout', '-q', 'main');
    let joue = false;
    entre.geste = () => { git(alpha, 'merge', '-q', '--ff-only', 'dark-blue/L1'); joue = true; };
    const s = await suivant(p);
    expect(joue).toBe(true);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting.map((w) => w.lot)).toEqual(['L1']);
    // au tirage suivant, le commit est dans HEAD, non revu : toujours retenu
    const apres = await suivant(p);
    expect(apres.next).toMatchObject({ lot: 'L2' });
    expect(apres.waiting[0]!.reason).toBe('L1 attend la revue (1 commit non revu)');
  });
});

describe('seconde revue L1094, mineur 2 — les runs du dépôt sont lus une fois par tirage', () => {
  it('un projet avec un lot en cours et des lots neufs : une seule lecture de ses états de run', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot en cours', 'Lot rendu', 'Lot neuf']);
    const plan = Plan.load(join(alpha, '.cadence/raf.yaml'));
    plan.setStatus('L1', 'doing', '2026-11-27');
    plan.save();
    runState(alpha, 'r1', 'L1', 'porte-rouge');
    runState(alpha, 'r2', 'L2', 'porte-rouge');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L3' });
    expect(s.waiting.map((w) => w.lot)).toEqual(['L1', 'L2']); // les deux lectures d'avant servent encore : en cours et neuf
    // L1231 : une lecture pour le tour (lots en revue retirés des tirables), une pour le tirage, qui relit les runs au moment de tirer
    expect(entre.lectures).toHaveLength(2);
  });
});

describe('seconde revue L1231, mineur 2 — le tour ne relit pas les runs d\'un projet sans lot à juger', () => {
  it('un projet dont tous les lots sont faits : aucune lecture de ses états de run par le tour', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot fait']);
    const plan = Plan.load(join(alpha, '.cadence/raf.yaml'));
    plan.setStatus('L1', 'done', '2026-11-27');
    plan.save();
    runState(alpha, 'r1', 'L1', 'porte-rouge');
    tourRow(alpha, '2026-11-27');
    expect(entre.lectures).toEqual([]);
  });
});

describe('seconde revue L1094 — un relevé retiré par un écrivain plus récent pendant qu\'un tirage le lit', () => {
  it('le lecteur relit la liste et rend le relevé plus récent, jamais « aucun relevé »', () => {
    const home = process.env.CADENCE_HOME!;
    const ancien = { lu: '2026-11-27T10:01:00.000Z', runs: [{ cle: 'alpha:L1', quoi: 'run L1 fini sur dark' }] };
    const recent = { lu: '2026-11-27T10:05:00.000Z', runs: [{ cle: 'alpha:L1', quoi: 'run L1 fini sur dark' }, { cle: 'alpha:L2', quoi: 'run L2 fini sur dark' }] };
    garderRunsVus(home, new Map([['dark', ancien]]));
    let joue = false;
    // entre la liste et la lecture du fichier listé, un autre tirage pose son relevé et fait le ménage
    entre.avantLecture = () => { garderRunsVus(home, new Map([['dark', recent]])); joue = true; };
    expect(lireRunsVus(home).get('dark')).toEqual(recent);
    expect(joue).toBe(true);
    expect(readdirSync(join(home, 'moteur', 'runs-vus', 'm-dark'))).toHaveLength(1);
  });

  it('le dossier vidé pendant la lecture (aucun relevé plus récent) : aucun relevé, sans lever ni boucler', () => {
    const home = process.env.CADENCE_HOME!;
    garderRunsVus(home, new Map([['dark', { lu: '2026-11-27T10:01:00.000Z', runs: [] }]]));
    entre.avantLecture = (f) => rmSync(f);
    expect(lireRunsVus(home).size).toBe(0);
  });
});
