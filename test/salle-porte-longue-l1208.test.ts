// L1208 — un run vivant dans sa porte (tests sous CADENCE_TEST_WORKERS=1, aucun cœur libre) ne donne aucun signe de vie pendant plus de 20 min :
// la salle ne le dit pas « bloqué » ; il l'est au-delà du délai des commandes de la porte (90 min par défaut, L812) ou quand son processus meurt.
// Hors de la porte, la règle des 20 min reste.
import { utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PORTE_BLOQUE_APRES_MIN, runDeEtat, statutDuRun, type EtatBrut } from '../src/salle/salle-etapes.js';
import { filDeBord } from '../src/salle/salle-evenements.js';
import { runsLocaux } from '../src/salle/salle-local.js';
// @ts-expect-error module de la page, sans déclaration de types
import { sousEtiquette } from '../templates/salle/disposition.mjs';
import { tempDir } from './helpers.js';
import { etatRun, projet } from './salle-helpers.js';

const MAINTENANT = new Date('2026-12-17T12:10:00Z');
const avant = (min: number) => new Date(MAINTENANT.getTime() - min * 60_000).toISOString();
const signaux = (o: Partial<Parameters<typeof statutDuRun>[1]> = {}) =>
  ({ vivant: true, dernier: MAINTENANT.toISOString(), maintenant: MAINTENANT, bloqueApresMin: 20, machine: 'm', ...o });
/** Un run en cours entré dans sa porte il y a `porte` min, après sa session. */
const enPorte = (porte: number, o: Partial<EtatBrut> = {}): EtatBrut => ({
  id: 'r', repo: '/x/projet', lot: 'L1', etat: 'en-cours', debut: avant(porte + 30),
  etapes: [{ nom: 'session', depuis: avant(porte + 29) }, { nom: 'porte', depuis: avant(porte) }], ...o,
});

describe('L1208 (1) vivant dans sa porte, sans événement depuis 25 min : pas bloqué', () => {
  it('en vol, « porte en cours depuis N min », N compté depuis l’entrée dans la porte ; sa carte le dit, pas « bloqué depuis »', () => {
    const s = signaux({ dernier: avant(25) });
    expect(statutDuRun(enPorte(25), s)).toEqual({ statut: 'vol', raison: 'porte en cours depuis 25 min' });
    expect(statutDuRun(enPorte(40), s)).toEqual({ statut: 'vol', raison: 'porte en cours depuis 40 min' });
    const r = runDeEtat(enPorte(25), s)!;
    expect(r.etape).toBe('Porte');
    expect(r.etapes.find((x) => x.nom === 'Porte')!.etat).toBe('actif');
    expect(r.reprendre).toBeUndefined();
    expect(sousEtiquette(r, MAINTENANT.getTime())).toBe('porte en cours depuis 25 min');
    expect(filDeBord([r], [], 20).some((x) => x.type === 'bloque')).toBe(false);
  });

  it('une porte rejouée (rouge, correction, porte) compte depuis sa dernière entrée, pas depuis la première', () => {
    const e = enPorte(70, { etapes: [{ nom: 'porte', depuis: avant(70) }, { nom: 'session', depuis: avant(50) }, { nom: 'porte', depuis: avant(30) }] });
    expect(statutDuRun(e, signaux({ dernier: avant(25) })).raison).toBe('porte en cours depuis 30 min');
  });

  it('sous les 20 min, rien ne change : en vol sans raison, comme avant', () => {
    expect(statutDuRun(enPorte(19), signaux({ dernier: avant(19) }))).toEqual({ statut: 'vol', raison: '' });
  });

  it('lu sur le disque : l’état écrit à l’entrée dans la porte, il y a 25 min, verrou vivant → en vol', () => {
    const p = tempDir(), repo = projet(p, 'app');
    const f = etatRun(p, { ...enPorte(25), id: '9', repo }, { vivant: true });
    for (const x of [f, f.replace(/\.json$/, '.verrou')]) utimesSync(x, new Date(avant(25)), new Date(avant(25)));
    const r = runsLocaux({ dossiers: [p], machine: 'm', maintenant: MAINTENANT, bloqueApresMin: 20, env: { CLAUDE_CONFIG_DIR: join(p, 'claude') } })[0]!;
    expect([r.statut, r.raison]).toEqual(['vol', 'porte en cours depuis 25 min']);
  });
});

describe('L1208 (2) bloqué au-delà du délai des commandes de la porte, ou si son processus meurt', () => {
  it('90 min par défaut : 89 min muet en vol, 90 min bloqué, la raison dit le délai', () => {
    expect(PORTE_BLOQUE_APRES_MIN).toBe(90);
    expect(statutDuRun(enPorte(89), signaux({ dernier: avant(89) })).statut).toBe('vol');
    expect(statutDuRun(enPorte(95), signaux({ dernier: avant(90) })))
      .toEqual({ statut: 'bloque', raison: 'porte sans événement depuis 90 min (délai de ses commandes : 90 min)' });
  });

  it('le silence compte, pas la durée de la porte : une porte de 2 h qui a écrit il y a 10 min est en vol', () => {
    expect(statutDuRun(enPorte(120), signaux({ dernier: avant(10) }))).toEqual({ statut: 'vol', raison: '' });
    expect(statutDuRun(enPorte(120), signaux({ dernier: avant(30) })).raison).toBe('porte en cours depuis 120 min');
  });

  it('un autre délai de porte est suivi, et dit dans la raison', () => {
    expect(statutDuRun(enPorte(45), signaux({ dernier: avant(45), porteApresMin: 40 })).raison).toBe('porte sans événement depuis 45 min (délai de ses commandes : 40 min)');
  });

  it('le fil de bord date le blocage au délai de la porte (dernier signe de vie + 90 min), pas aux 20 min d’un run hors porte', () => {
    const r = runDeEtat(enPorte(100), signaux({ dernier: avant(95) }))!;
    const ev = filDeBord([r], [], 20).find((x) => x.type === 'bloque')!;
    expect(ev.heure).toBe(new Date(Date.parse(avant(95)) + 90 * 60_000).toISOString());
    const autre = runDeEtat(enPorte(100), signaux({ dernier: avant(95), porteApresMin: 60 }))!;
    expect(filDeBord([autre], [], 20).find((x) => x.type === 'bloque')!.heure).toBe(new Date(Date.parse(avant(95)) + 60 * 60_000).toISOString());
  });

  it('processus mort dans sa porte : bloqué tout de suite, même muet depuis 1 min', () => {
    const r = runDeEtat(enPorte(5), signaux({ vivant: false, dernier: avant(1) }))!;
    expect([r.statut, r.raison, r.arrete]).toEqual(['bloque', 'processus du run arrêté', true]);
  });
});

describe('L1208 (3) vivant hors de sa porte : la règle des 20 min reste', () => {
  it('session, revue, intégration, ou porte finie puis session de correction : bloqué à 20 min sans événement', () => {
    const s = signaux({ dernier: avant(25) }), bloque = { statut: 'bloque', raison: 'sans événement depuis 25 min' };
    expect(statutDuRun(enPorte(0, { etapes: [{ nom: 'session', depuis: avant(30) }] }), s)).toEqual(bloque);
    expect(statutDuRun(enPorte(0, { etapes: undefined }), s)).toEqual(bloque);
    for (const nom of ['revue', 'integration', 'qa'])
      expect(statutDuRun(enPorte(30, { etapes: [{ nom: 'porte', depuis: avant(30) }, { nom, depuis: avant(26) }] }), s)).toEqual(bloque);
    expect(statutDuRun(enPorte(60, { etapes: [{ nom: 'porte', depuis: avant(60) }, { nom: 'session', depuis: avant(40) }] }), s)).toEqual(bloque);
    // le fil de bord le date toujours à dernier + 20 min
    const r = runDeEtat(enPorte(0, { etapes: [{ nom: 'session', depuis: avant(30) }] }), s)!;
    expect(filDeBord([r], [], 20).find((x) => x.type === 'bloque')!.heure).toBe(new Date(Date.parse(avant(25)) + 20 * 60_000).toISOString());
  });
});
