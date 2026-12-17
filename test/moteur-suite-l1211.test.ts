import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { passage } from '../src/lead/moteur.js';
import { ecrireEtat, type EtatMoteur } from '../src/lead/moteur-etat.js';
import { tousLesLots } from '../src/lead/suivant.js';
import { sharedStateDir, writeLock } from '../src/session/state.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L1211 : suite de L1096, les trois défauts du second avis Codex rejoués par le lead le 17-12 (preuves node -e) :
// 1) deux lots du même dépôt qui déclarent la même ressource `uses:` partaient ensemble (le run de L1 ne tenait pas sa ressource) ;
// 2) la correction de L2 partait pendant que L1 tournait sur le même fichier déclaré (« fichiers : ») ;
// 3) `suivant --tous` disait « run fini, à récupérer » un run lancé par le moteur il y a 10 min, la grâce passée, que sa machine montrait en cours.

const T = '2026-12-12';
const NOW = new Date('2026-12-12T10:00:00Z');
const avant = (min: number): string => new Date(NOW.getTime() - min * 60_000).toISOString();

let p: string;
let home: string;
let saved: string | undefined;
beforeEach(() => {
  p = tempDir();
  home = join(p, 'h');
  saved = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
});
afterEach(() => {
  if (saved === undefined) delete process.env.CADENCE_HOME;
  else process.env.CADENCE_HOME = saved;
  cleanupTempDirs();
});

type LotJ = { id: string; status?: 'todo' | 'doing'; uses?: string[]; fichiers?: string };

/** Le projet `nom` sous le parent : son dépôt git et son plan (lots à faire par défaut). */
function projet(nom: string, lots: LotJ[]): void {
  const d = join(p, nom);
  mkdirSync(join(d, '.cadence'), { recursive: true });
  execFileSync('git', ['init', '-q', d], { stdio: 'ignore' });
  writeFileSync(join(d, '.cadence/raf.yaml'), JSON.stringify({
    version: 1, project: nom, prefix: 'L',
    lots: lots.map((l) => ({
      id: l.id, title: l.id, status: l.status ?? 'todo', created: T, estimate: 1, ...(l.uses ? { uses: l.uses } : {}),
      ...(l.fichiers ? { notes: [{ date: T, text: `fichiers : ${l.fichiers}` }] } : {}),
    })),
  }));
}

/** Le cadence.yaml du parent : la machine dark (2 places) dont l'état est le fichier `runs` (ou une commande qui échoue). */
function parent(o: { resources?: string[]; corriger?: boolean; etat?: string } = {}): void {
  writeFileSync(join(p, 'cadence.yaml'), JSON.stringify({
    ...(o.resources ? { resources: o.resources } : {}),
    moteur: { machines: [{ id: 'dark', places: 2, etat: o.etat ?? 'cat runs', lancer: 'true', ...(o.corriger ? { corriger: 'true' } : {}) }] },
  }));
}

const runs = (rs: object[]): void => writeFileSync(join(p, 'runs'), JSON.stringify(rs));
const opts = () => ({ home, env: process.env, now: NOW, horloge: () => NOW, cap: 3 });
const passe = (): string[] => passage(p, T, opts());
const lancesDe = (lignes: string[], cle: string): string[] => lignes.filter((l) => /^(lancé|correction) /.test(l) && l.includes(`${cle} `));

describe('L1211 (1) — un lot ne part pas à côté d\'un run qui tient la même ressource', () => {
  it('preuve 1 : L1 (uses gpu) tourne sur dark, L2 (uses gpu) du même dépôt n\'est ni lancé ni proposé', () => {
    parent({ resources: ['gpu'] });
    projet('a', [{ id: 'L1', uses: ['gpu'] }, { id: 'L2', uses: ['gpu'] }]);
    runs([{ projet: 'a', lot: 'L1', id: 'r1' }]);
    expect(tousLesLots(p, T, opts()).lots.map((l) => `${l.project}:${l.lot}`)).not.toContain('a:L2');
    expect(lancesDe(passe(), 'a:L2')).toEqual([]);
  });

  it('la ressource est partagée par les projets du parent : b:L1 (uses gpu) ne part pas à côté du run de a:L1 (uses gpu)', () => {
    parent({ resources: ['gpu'] });
    projet('a', [{ id: 'L1', uses: ['gpu'] }]);
    projet('b', [{ id: 'L1', uses: ['gpu'] }]);
    runs([{ projet: 'a', lot: 'L1', id: 'r1' }]);
    expect(tousLesLots(p, T, opts()).lots.map((l) => `${l.project}:${l.lot}`)).toEqual([]);
    expect(lancesDe(passe(), 'b:L1')).toEqual([]);
  });

  it('un lot lancé par le moteur à l\'instant (pas encore vu sur sa machine) tient aussi sa ressource', () => {
    parent({ resources: ['gpu'] });
    projet('a', [{ id: 'L1', uses: ['gpu'] }, { id: 'L2', uses: ['gpu'] }]);
    runs([]);
    // un passage : L1 part ; L2, même ressource, reste (deux places libres sur dark)
    const l = passe();
    expect(lancesDe(l, 'a:L1')).toHaveLength(1);
    expect(lancesDe(l, 'a:L2')).toEqual([]);
  });

  it('sans ressource commune, le lot part à côté (non-régression L1096)', () => {
    parent({ resources: ['gpu', 'banc2'] });
    projet('a', [{ id: 'L1', uses: ['gpu'] }, { id: 'L2', uses: ['banc2'] }, { id: 'L3' }]);
    runs([{ projet: 'a', lot: 'L1', id: 'r1' }]);
    expect(tousLesLots(p, T, opts()).lots.map((l) => l.lot)).toEqual(['L2', 'L3']);
  });
});

describe('L1211 (2) — une correction ne part pas à côté d\'un run qui touche ses fichiers ou tient sa ressource', () => {
  const corrigerL2 = (): void => {
    const etat: Partial<EtatMoteur> = { lances: [{ projet: 'a', lot: 'L2', machine: 'dark', a: T, fini: T, correction: { a: T, n: 1, fichier: 'revue' } } as EtatMoteur['lances'][number]] };
    ecrireEtat(home, etat as EtatMoteur);
  };

  it('preuve 2 : L1 tourne sur src/a.ts, la correction de L2 (src/a.ts) attend', () => {
    parent({ corriger: true });
    projet('a', [{ id: 'L1', fichiers: 'src/a.ts' }, { id: 'L2', fichiers: 'src/a.ts' }]);
    runs([{ projet: 'a', lot: 'L1', id: 'r1' }]);
    corrigerL2();
    const l = passe();
    expect(lancesDe(l, 'a:L2')).toEqual([]);
    // elle attend le run de L1 : une raison valable de place libre, pas un trou (L1096)
    expect(l.join('\n')).not.toMatch(/trou/);
    expect(l).toEqual([expect.stringMatching(/^machine dark : 1\/2 places prises — libre, .*a:L2 correction en attente \(à côté de run L1 en cours sur dark \(r1\) : fichiers déclarés ou ressource en commun\)\)$/)]);
  });

  it('dépôt tenu par une livraison : la correction attend, et c\'est un trou (comme au tirage)', () => {
    parent({ corriger: true });
    projet('a', [{ id: 'L2' }]);
    runs([]);
    corrigerL2();
    const depot = join(p, 'a');
    // le verrou de cadence deliver, posé par ce processus (vivant)
    expect(writeLock(sharedStateDir(depot), { pid: process.pid, sha: 'abc1234def', started: '2026-12-12T09:00:00.000Z' })).toBe(true);
    const l = passe();
    expect(lancesDe(l, 'a:L2')).toEqual([]);
    expect(l.join('\n')).toMatch(/trou/);
  });

  it('fichiers disjoints : la correction part à côté du run', () => {
    parent({ corriger: true });
    projet('a', [{ id: 'L1', fichiers: 'src/a.ts' }, { id: 'L2', fichiers: 'src/b.ts' }]);
    runs([{ projet: 'a', lot: 'L1', id: 'r1' }]);
    corrigerL2();
    expect(lancesDe(passe(), 'a:L2')).toEqual(['correction a:L2 sur dark · correction n° 1 (revue revue)']);
  });

  it('même ressource : la correction de L2 (uses gpu) attend que L1 (uses gpu) finisse ; L2 en cours au plan ne se bloque pas lui-même', () => {
    parent({ resources: ['gpu'], corriger: true });
    projet('a', [{ id: 'L1', uses: ['gpu'] }, { id: 'L2', status: 'doing', uses: ['gpu'] }]);
    corrigerL2();
    runs([{ projet: 'a', lot: 'L1', id: 'r1' }]);
    expect(lancesDe(passe(), 'a:L2')).toEqual([]);
    runs([{ projet: 'a', lot: 'L1', id: 'r1', fini: true }]);
    expect(lancesDe(passe(), 'a:L2')).toEqual(['correction a:L2 sur dark · correction n° 1 (revue revue)']);
  });
});

describe('L1211 (3) — un run lancé par le moteur que sa machine montre en cours n\'est pas dit fini', () => {
  const lanceL1 = (): void => {
    ecrireEtat(home, { lances: [{ projet: 'a', lot: 'L1', machine: 'dark', run: 'r1', a: avant(10) }] } as unknown as EtatMoteur);
  };
  const tous = () => tousLesLots(p, T, opts());

  it('preuve 3 : lancé il y a 10 min, r1 en cours sur dark → L1 tourne, rien « à récupérer »', () => {
    parent({ resources: ['gpu'] });
    projet('a', [{ id: 'L1', status: 'doing', uses: [] }, { id: 'L2', uses: [] }]);
    runs([{ projet: 'a', lot: 'L1', id: 'r1' }]);
    lanceL1();
    const t = tous();
    expect(t.waiting.map((w) => w.reason)).toEqual(['L1 tourne : run L1 en cours sur dark (r1)']);
    expect(JSON.stringify(t)).not.toMatch(/à récupérer|run fini/);
    expect(t.lots[0]).toMatchObject({ lot: 'L2', beside: ['L1'] });
  });

  it('le run montré en cours sans id (lancement sans run connu) : reconnu par son lot, pas fini non plus', () => {
    parent();
    projet('a', [{ id: 'L1', status: 'doing' }]);
    runs([{ projet: 'a', lot: 'L1' }]);
    ecrireEtat(home, { lances: [{ projet: 'a', lot: 'L1', machine: 'dark', a: avant(10) }] } as unknown as EtatMoteur);
    expect(JSON.stringify(tous())).not.toMatch(/à récupérer/);
  });

  it('absent de sa machine après la grâce : fini, à récupérer (le vrai cas reste dit)', () => {
    parent();
    projet('a', [{ id: 'L1', status: 'doing' }]);
    runs([]);
    lanceL1();
    expect(tous().waiting.map((w) => w.reason)).toEqual([expect.stringMatching(/^L1 : lancé sur dark à 09:50 UTC par le moteur, run fini, à récupérer et intégrer$/)]);
  });

  it('machine illisible sans relevé : ni fini ni repris, compté au plafond du dépôt', () => {
    parent({ etat: 'false' });
    projet('a', [{ id: 'L1', status: 'doing' }, { id: 'L2' }]);
    lanceL1();
    const t = tous();
    expect(JSON.stringify(t)).not.toMatch(/run fini/);
    expect(t.waiting.find((w) => w.lot === 'L1')?.reason).toMatch(/^L1 : L1 lancé sur dark à 09:50 UTC, machine illisible : fini ou non, à vérifier sur dark avant de relancer$/);
    expect(t.lots.map((l) => l.lot)).toEqual(['L2']);
    expect(t.lots[0]!.beside).toEqual(['L1']);
  });
});
