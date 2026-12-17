import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { filesOverlap, lotFiles } from '../src/plan/lot-files.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L892 (D-38) : deux lots d'un même dépôt ensemble quand les fichiers qu'ils toucheront ne se recoupent pas. Le tour (ligne
// « prochain dans l'ordre ») et cadence suivant proposent un lot du dépôt d'un cadence run vivant quand la note « fichiers : … »
// des deux lots les dit disjoints ; sans note, ou avec un recoupement, ou à deux runs déjà, le dépôt reste tenu.
// L1096 (D-75) : un run ne tient plus son dépôt ; seul un recoupement déclaré des deux côtés écarte un lot, et deux runs remplissent le dépôt.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-12-08T10:00:00Z');

async function cad(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const code = await run(argv, {
    cwd: dir, env: { RAF_TODAY: '2026-12-08', HOME: home, CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: () => {}, now: () => T0,
  });
  return { code, out: out.join('\n') };
}

/** Le projet `proj` sous un dossier parent neuf, avec ses lots (titre, notes) ; rend le dossier parent. */
async function parentWith(lots: { title: string; notes?: string[] }[]): Promise<string> {
  const parent = tempDir();
  const dir = join(parent, 'proj');
  mkdirSync(dir, { recursive: true });
  await cad(dir, 'init', '--project', 'proj', '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const l of lots) {
    const id = plan.add(l.title, '2026-12-08', { estimate: 1 });
    for (const n of l.notes ?? []) plan.note(id, n, '2026-12-08');
  }
  plan.save();
  return parent;
}

const suivant = async (parent: string) => {
  const r = await cad(parent, 'suivant', '--json');
  return JSON.parse(r.out) as { next: { project: string; lot: string; beside?: string[] } | null; reason?: string; skipped: { project: string; reason: string }[] };
};

describe('L892 — fichiers d\'un lot', () => {
  it('la dernière note « fichiers : » donne les chemins, sans backticks ni ./ ni / de fin ; sans note : inconnus', () => {
    const notes = (...t: string[]) => ({ notes: t.map((text) => ({ date: '2026-12-08', text })) });
    expect(lotFiles(notes('fichiers : `src/a.ts`, ./docs/ test/x.test.ts'))).toEqual(['src/a.ts', 'docs', 'test/x.test.ts']);
    expect(lotFiles(notes('Fichiers : src/a.ts', 'autre note', 'fichiers : src/b.ts'))).toEqual(['src/b.ts']);
    expect(lotFiles(notes('autre note'))).toBeNull();
    expect(lotFiles(notes('fichiers :'))).toBeNull();
  });

  it('recoupement : même fichier, fichier d\'un dossier déclaré, motif *, au plus large', () => {
    expect(filesOverlap(['src/a.ts'], ['src/b.ts'])).toBeNull();
    expect(filesOverlap(['src/a.ts'], ['src/a.ts'])).toEqual(['src/a.ts', 'src/a.ts']);
    expect(filesOverlap(['src/lead'], ['src/lead/suivant.ts'])).not.toBeNull();
    expect(filesOverlap(['src/lead-x.ts'], ['src/lead'])).toBeNull(); // même début, pas le même dossier
    expect(filesOverlap(['test/lead-*.test.ts'], ['test/lead-tour.test.ts'])).not.toBeNull();
    expect(filesOverlap(['test/lead-*'], ['test'])).not.toBeNull();
    expect(filesOverlap(['src/*'], ['test/*'])).toBeNull();
    expect(filesOverlap(['src/*'], ['src/lead/*'])).not.toBeNull();
  });
});

describe('L892 — cadence suivant et le tour à côté d\'un run vivant', () => {
  it('fichiers disjoints : le lot du même dépôt est proposé, à côté du run, dans suivant et dans le tour', async () => {
    const p = await parentWith([
      { title: 'Lot du run', notes: ['fichiers : src/a.ts, docs/a.md'] },
      { title: 'Lot voisin', notes: ['fichiers : src/b.ts'] },
    ]);
    writeRun(home, p, 'r1', { lot: 'L1' });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'proj', lot: 'L2', beside: ['L1'] });
    expect(s.skipped).toEqual([]);
    const texte = await cad(p, 'suivant');
    expect(texte.code).toBe(0);
    expect(texte.out.split('\n')[0]).toBe('proj:L2 · Lot voisin · neuf · à côté du run de L1 · créneaux libres 2 sur 3');
    const tour = await cad(p, 'lead', 'tour');
    expect(tour.out).toContain('prochain dans l\'ordre : proj:L2 Lot voisin (à côté du run de L1)');
  });

  it('un lot qui recoupe est écarté, le suivant disjoint du plan est proposé', async () => {
    const p = await parentWith([
      { title: 'Lot du run', notes: ['fichiers : src/lead/'] },
      { title: 'Lot qui recoupe', notes: ['fichiers : src/lead/suivant.ts'] },
      { title: 'Lot disjoint', notes: ['fichiers : docs/x.md'] },
    ]);
    writeRun(home, p, 'r1', { lot: 'L1' });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L3', beside: ['L1'] });
  });

  // L1096 (D-75, « il n'y a plus de raison de bloquer ») : sans note d'un côté, rien n'est connu qui recoupe ; le lot part à côté (avant : dépôt tenu)
  it('L1096 — sans note « fichiers : » au lot du run : le lot voisin part à côté', async () => {
    const p = await parentWith([{ title: 'Lot du run' }, { title: 'Lot voisin', notes: ['fichiers : src/b.ts'] }]);
    writeRun(home, p, 'r1', { lot: 'L1' });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'proj', lot: 'L2', beside: ['L1'] });
    expect(s.skipped).toEqual([]);
  });

  it('L1096 — un lot candidat sans note « fichiers : » part à côté d\'un run', async () => {
    const p = await parentWith([{ title: 'Lot du run', notes: ['fichiers : src/a.ts'] }, { title: 'Lot sans fichiers' }]);
    writeRun(home, p, 'r1', { lot: 'L1' });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2', beside: ['L1'] });
  });

  it('deux runs vivants dans le dépôt : un troisième lot attend, même disjoint', async () => {
    const p = await parentWith([
      { title: 'Lot A', notes: ['fichiers : src/a.ts'] },
      { title: 'Lot B', notes: ['fichiers : src/b.ts'] },
      { title: 'Lot C', notes: ['fichiers : src/c.ts'] },
    ]);
    writeRun(home, p, 'r1', { lot: 'L1' });
    writeRun(home, p, 'r2', { lot: 'L2' });
    const s = await suivant(p);
    expect(s.next).toBeNull();
    expect(s.skipped).toEqual([{ project: 'proj', reason: 'dépôt tenu : cadence run r1 (L1) vivant, cadence run r2 (L2) vivant (2 runs au plus par dépôt)', plein: true }]);
  });
});
