// L1382 (P6) : les runs passés d'une machine. États de la forme de ceux de test/fixtures/salle-11-12/etats.json ; projets et lots inventés.
import { statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { etatDeCetteMachine } from '../src/salle/salle-commande.js';
import { trouverSalle } from '../src/salle/salle-config.js';
import type { EtatBrut } from '../src/salle/salle-etapes.js';
import { lireLocale, memoireLocale } from '../src/salle/salle-local.js';
import { passeDeEtat, passesLues, passesRecentes } from '../src/salle/salle-passes.js';
import type { PasseRun } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { etatRun } from './salle-helpers.js';

const T = new Date('2026-12-30T17:00:00Z'), H = 3600_000, avant = (heures: number) => new Date(T.getTime() - heures * H).toISOString();
const ETAT = { id: 'r1', repo: '/srv/projets/alpha', lot: 'L1', demande: 'Lot L1', etat: 'integre', debut: avant(30), cout_usd: 1.25,
  etapes: [{ nom: 'session', depuis: avant(30) }, { nom: 'porte', depuis: avant(29) }, { nom: 'session', depuis: avant(28) }, { nom: 'fin', depuis: avant(27) }] };
const passe = (plus: Record<string, unknown> = {}) => passeDeEtat({ ...ETAT, ...plus } as unknown as EtatBrut);

describe('le run passé d’un état', () => {
  it('ses étapes dans l’ordre, deux sessions comprises, son coût et sa fin', () => {
    expect(passe()).toEqual({ id: 'r1', projet: 'alpha', lot: 'L1', debut: avant(30), fin: avant(27), etat: 'integre', cout: 1.25,
      passages: [{ nom: 'Session', debut: avant(30), fin: avant(29) }, { nom: 'Porte', debut: avant(29), fin: avant(28) }, { nom: 'Session', debut: avant(28), fin: avant(27) }] });
  });
  it('un run en cours, en attente ou en pause de quota n’est pas passé ; clos, il l’est', () => {
    expect(['en-cours', 'attente', 'quota'].map((etat) => passe({ etat }))).toEqual([null, null, null]);
    expect(passe({ etat: 'attente', clos: { integre: false, le: avant(26) } })).not.toBeNull();
  });
  it('un état qui ne dit pas quand il a fini n’est pas rendu : rien n’est supposé', () => { expect(passe({ etapes: undefined })).toBeNull(); });
  it('sans coût écrit, aucun coût : pas un zéro', () => { expect(passe({ cout_usd: undefined })).not.toHaveProperty('cout'); });
});

describe('les 14 jours', () => {
  const p = (id: string, heures: number) => ({ ...passe()!, id, fin: avant(heures) });
  it('14 × 24 h compris, au-delà non ; du plus ancien au plus récent ; le même tableau quand rien n’a changé', () => {
    const toutes = [p('a', 1), p('b', 336), p('c', 336.01)], lues = passesRecentes(toutes, T);
    expect(lues.map((x) => x.id)).toEqual(['b', 'a']);
    expect(passesRecentes(toutes, T, lues)).toBe(lues);
    expect(passesRecentes(toutes.slice(0, 1), T, lues)).not.toBe(lues);
  });
});

describe('les passes d’une autre machine', () => {
  it('absentes (version plus ancienne) : rien n’en est su, ce n’est pas une liste vide', () => { expect([passesLues(undefined), passesLues([])]).toEqual([{}, { passes: [] }]); });
  it('une passe mal formée est écartée, les autres restent', () => {
    const bonne = passe() as PasseRun;
    expect(passesLues([null, 3, { ...bonne, fin: 'hier' }, { ...bonne, cout: '1' }, { ...bonne, lots: 'L1' }, { ...bonne, passages: [{ nom: 'Porte' }] }, { ...bonne, passages: undefined }, bonne]).passes).toEqual([bonne]);
  });
});

describe('la lecture de cette machine', () => {
  afterEach(() => { vi.useRealTimers(); });
  const lire = (d: string, memoire = memoireLocale()) => lireLocale({ dossiers: [d], machine: 'tour', maintenant: T, bloqueApresMin: 20, env: {}, memoire });
  it('un run fini il y a 27 h n’est plus dans la vue, mais il est dans les passes, que `--etat` rend', () => {
    const d = tempDir();
    const f = etatRun(d, { ...ETAT, repo: join(d, 'alpha') } as never);
    utimesSync(f, new Date(avant(27)), new Date(avant(27)));
    expect([lire(d).runs, lire(d).passes.map((p) => p.id)]).toEqual([[], ['r1']]);
    expect(etatDeCetteMachine(trouverSalle([d]), [d], {}, T).passes!.map((p) => [p.id, p.cout])).toEqual([['r1', 1.25]]);
  });
  it.each<[string, unknown]>([['un objet', {}], ['un texte', 'session'], ['un trou', [null]], ['une heure impossible', [{ nom: 'session', depuis: 'x' }, { nom: 'fin', depuis: 'y' }]]])(
    'un vieil état aux étapes mal formées (%s) est ignoré : la machine reste lue', (_, etapes) => {
      const d = tempDir();
      for (const [id, plus] of [['r1', {}], ['r2', { etapes }]] as const) { const f = etatRun(d, { ...ETAT, id, repo: join(d, 'alpha'), ...plus } as never); utimesSync(f, new Date(avant(100)), new Date(avant(100))); }
      expect(lire(d).passes.map((p) => p.id)).toEqual(['r1']);
    });
  it('un début vide ou impossible : pas de passe', () => { expect([passe({ debut: '' }), passe({ debut: 'x' })]).toEqual([null, null]); });
  it('un état inchangé n’est pas relu ; réécrit avec la même taille et la même date, il l’est', () => {
    const d = tempDir(), f = etatRun(d, { ...ETAT, repo: join(d, 'alpha') } as never), memoire = memoireLocale(), date = statSync(f).mtime;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10_000 }); // écrit depuis plus de 2 s
    const a = lire(d, memoire), lu = memoire.etats.get(f)!.e;
    expect(lire(d, memoire).passes).toBe(a.passes);
    expect(memoire.etats.get(f)!.e).toBe(lu);
    writeFileSync(f, JSON.stringify({ ...ETAT, repo: join(d, 'alpha'), cout_usd: 9.75 }));
    utimesSync(f, date, date);
    vi.setSystemTime(Date.now() + 10_000);
    expect(lire(d, memoire).passes[0]!.cout).toBe(9.75);
  });
});
