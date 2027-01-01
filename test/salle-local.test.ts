// L1347 : combien de temps un run reste lu, et une machine lue dans un dossier sans états. États de la forme de test/salle-helpers.ts (etatRun).
import { mkdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { etatDeCetteMachine } from '../src/salle/salle-commande.js';
import { trouverSalle } from '../src/salle/salle-config.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import { tempDir } from './helpers.js';
import { etatRun } from './salle-helpers.js';

const T = new Date('2026-12-30T12:00:00Z'), H = 3600_000;

describe('la fenêtre d’un run', () => {
  const lus = (heures: number, etat: Record<string, unknown>) => {
    const d = tempDir(), fin = new Date(T.getTime() - heures * H);
    const f = etatRun(d, { id: 'r1', repo: join(d, 'alpha'), lot: 'L1', debut: new Date(fin.getTime() - H).toISOString(), etapes: [{ nom: 'fin', depuis: fin.toISOString() }], ...etat } as never);
    utimesSync(f, fin, fin);
    return runsLocaux({ dossiers: [d], machine: 'tour', maintenant: T, bloqueApresMin: 20, env: {} }).map((r) => [r.id, !!r.arrete]);
  };
  it('arrêté en route : 72 h', () => {
    expect([lus(23, { etat: 'interrompu' }), lus(25, { etat: 'interrompu' }), lus(72, { etat: 'interrompu' }), lus(73, { etat: 'interrompu' })]).toEqual([[['r1', true]], [['r1', true]], [['r1', true]], []]);
    expect(lus(25, { etat: 'porte-rouge' })).toEqual([['r1', true]]);
  });
  it('fini ou intégré : 24 h', () => {
    expect([lus(23, { etat: 'integre', integre: 'a41c9e0' }), lus(25, { etat: 'integre', integre: 'a41c9e0' })]).toEqual([[['r1', false]], []]);
  });
  it('clos : plus rendu, même arrêté en route', () => { expect(lus(2, { etat: 'interrompu', clos: { integre: false } })).toEqual([]); });
});

describe('cadence salle --etat dans un dossier sans états (L1158)', () => {
  const etat = (d: string) => etatDeCetteMachine(trouverSalle([d]), [d], {}, T);
  it('aucun dossier lu n’a de .cadence-run : la commande échoue et nomme le dossier, elle ne rend pas « aucun run »', () => {
    const d = tempDir();
    expect(() => etat(d)).toThrow(`aucun dossier d'états (.cadence-run) dans ${d}`);
  });
  it('un dossier d’états vide est une machine sans run', () => {
    const d = tempDir();
    mkdirSync(join(d, '.cadence-run'));
    expect(etat(d).runs).toEqual([]);
  });
});
