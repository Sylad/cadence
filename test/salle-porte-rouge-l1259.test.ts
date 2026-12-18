// L1259 — vu par Sylvain le 18-12 à 17 h 28 (maritime-atlas:E-GL3.3) : la porte complète a été rouge, la session la corrige depuis 7 min, et
// « À bord » montrait « Session · en cours 14 min » ET « Porte · ✓ fait » barre pleine. Une porte rouge que la session corrige est rouge
// (« rouge · correction en cours »), jamais faite ; rejouée, elle redevient l'étape en cours ; la revue d'une porte rejouée verte reste faite (L1126).
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PORTE_A_REJOUER, PORTE_EN_CORRECTION, runDeEtat, type EtatBrut } from '../src/salle/salle-etapes.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import type { RunSalle } from '../src/salle/salle-types.js';
// @ts-expect-error module de la page, sans déclaration de types
import { casesDuRun } from '../templates/salle/bord.mjs';
import { tempDir } from './helpers.js';
import { etatRun, projet } from './salle-helpers.js';

const MAINTENANT = new Date('2026-12-18T16:28:00Z'); // 17 h 28 à Paris
const avant = (min: number) => new Date(MAINTENANT.getTime() - min * 60_000).toISOString();
const signaux = { vivant: true, dernier: avant(1), maintenant: MAINTENANT, bloqueApresMin: 20, machine: 'm' };

/** E-GL3.3 à 17 h 28 : session lancée 17 h 14, porte complète rouge, la même session corrige depuis 7 min (correction ouverte, sans verdict). */
const egl33 = (o: Partial<EtatBrut> = {}): EtatBrut => ({
  id: 'r', repo: '/x/maritime-atlas', lot: 'E-GL3.3', etat: 'en-cours', debut: avant(14),
  etapes: [{ nom: 'session', depuis: avant(14) }, { nom: 'porte', depuis: avant(10) }, { nom: 'session', depuis: avant(7) }],
  corrections: [{ rouge: 'La porte complète est rouge après ton travail' } as { verte?: boolean }], ...o,
});
const chaine = (r: RunSalle) => r.etapes.map((x) => [x.nom, x.etat]);
const porte = (r: RunSalle) => r.etapes.find((x) => x.nom === 'Porte')!;
type Case = { nom: string; etat: string; texte: string };
const cases = (r: RunSalle): Case[] => casesDuRun(r, { machines: [{ runs: [r] }], evenements: [], sources: [] }, MAINTENANT.getTime());
const caseDe = (r: RunSalle, nom: string) => cases(r).find((c) => c.nom === nom)!;

describe('L1259 (1) une porte rouge que la session corrige est rouge, jamais « fait »', () => {
  it('E-GL3.3 : Session en cours (seule case animée), Porte rouge « rouge · correction en cours »', () => {
    const r = runDeEtat(egl33(), signaux)!;
    expect(r.statut).toBe('vol');
    expect(r.etape).toBe('Session');
    expect(chaine(r)).toEqual([['Lancé', 'fait'], ['Session', 'actif'], ['Porte', 'rouge'], ['Intégré', 'avenir']]);
    expect(porte(r).note).toBe(PORTE_EN_CORRECTION);
    expect(porte(r).fin).toBeUndefined(); // une porte faite aurait sa fin, et sa barre pleine
    expect(caseDe(r, 'Session')).toMatchObject({ etat: 'on' });
    expect(caseDe(r, 'Porte')).toMatchObject({ etat: 'rouge', texte: `✕ ${PORTE_EN_CORRECTION}` });
    expect(cases(r).filter((c) => c.etat === 'on').map((c) => c.nom)).toEqual(['Session']);
    expect(cases(r).some((c) => c.texte.startsWith('✓'))).toBe(false);
  });

  it('lu depuis le fichier d’état du run, comme la salle le lit', () => {
    const p = tempDir(), depot = projet(p, 'maritime-atlas'), e = egl33({ repo: depot });
    etatRun(p, { ...e, id: e.id, repo: depot }, { vivant: true });
    const r = runsLocaux({ dossiers: [p], machine: 'm', maintenant: MAINTENANT, bloqueApresMin: 20, env: { CLAUDE_CONFIG_DIR: join(p, 'claude') } })[0]!;
    expect(chaine(r)).toEqual([['Lancé', 'fait'], ['Session', 'actif'], ['Porte', 'rouge'], ['Intégré', 'avenir']]);
  });

  it('la correction arrêtée (session en échec, processus mort) ou en attente (question, quota) : porte « rouge · à rejouer »', () => {
    for (const [o, s] of [[{ etat: 'echec' }, signaux], [{}, { ...signaux, vivant: false }], [{ etat: 'attente' }, signaux], [{ etat: 'quota' }, signaux]] as const) {
      const r = runDeEtat(egl33(o), s)!;
      expect(porte(r), JSON.stringify(o)).toMatchObject({ etat: 'rouge', note: PORTE_A_REJOUER });
      expect(caseDe(r, 'Porte').texte).toBe(`✕ ${PORTE_A_REJOUER}`);
    }
  });

  it('la porte rejouée rouge une 2e fois (correction 1 posée rouge, correction 2 ouverte) : toujours rouge', () => {
    const e = egl33({
      etapes: [...egl33().etapes!, { nom: 'porte', depuis: avant(5) }, { nom: 'session', depuis: avant(2) }],
      corrections: [{ verte: false }, {}],
    });
    expect(chaine(runDeEtat(e, signaux)!)).toEqual([['Lancé', 'fait'], ['Session', 'actif'], ['Porte', 'rouge'], ['Intégré', 'avenir']]);
    // la dernière correction posée rouge sans nouvelle ouverte (état lu entre les deux écritures) : la porte d'avant reste rouge
    expect(porte(runDeEtat(egl33({ corrections: [{ verte: false }] }), signaux)!).etat).toBe('rouge');
  });
});

describe('L1259 (2) quand la porte rejoue, elle redevient l’étape en cours', () => {
  it('porte notée après la correction : Porte active (seule animée), Session faite', () => {
    const r = runDeEtat(egl33({ etapes: [...egl33().etapes!, { nom: 'porte', depuis: avant(1) }] }), signaux)!;
    expect(r.etape).toBe('Porte');
    expect(chaine(r)).toEqual([['Lancé', 'fait'], ['Session', 'fait'], ['Porte', 'actif'], ['Intégré', 'avenir']]);
    expect(porte(r).note).toBeUndefined();
    expect(cases(r).filter((c) => c.etat === 'on').map((c) => c.nom)).toEqual(['Porte']);
  });

  it('porte rejouée verte puis intégré : tout est fait, la correction verte ne rend rien rouge', () => {
    const etapes = [...egl33().etapes!, { nom: 'porte', depuis: avant(4) }, { nom: 'integration', depuis: avant(2) }, { nom: 'fin', depuis: avant(1) }];
    const r = runDeEtat(egl33({ etat: 'integre', integre: 'abc1234', etapes, corrections: [{ verte: true }] }), signaux)!;
    expect(chaine(r)).toEqual([['Lancé', 'fait'], ['Session', 'fait'], ['Porte', 'fait'], ['Intégré', 'fait']]);
    // fini sans que la correction ait été posée (état ancien) : fini reste fait partout
    expect(chaine(runDeEtat(egl33({ etat: 'integre', integre: 'abc1234', etapes }), signaux)!).every(([, x]) => x === 'fait')).toBe(true);
  });
});

describe('L1259 (3) la revue d’une porte rejouée verte reste faite (L1126)', () => {
  it('correction verte, revue passée, session de correction de revue : Porte et Revue faites', () => {
    const etapes = [...egl33().etapes!, { nom: 'porte', depuis: avant(6) }, { nom: 'revue', depuis: avant(4) }, { nom: 'session', depuis: avant(2) }];
    const r = runDeEtat(egl33({ etapes, corrections: [{ verte: true }], boucle: {} }), signaux)!;
    expect(chaine(r)).toEqual([['Lancé', 'fait'], ['Session', 'actif'], ['Porte', 'fait'], ['Revue', 'fait'], ['Intégré', 'avenir']]);
    expect(caseDe(r, 'Porte')).toMatchObject({ etat: 'ok', texte: '✓ fait' });
  });

  it('sans aucune correction (porte jamais rouge), une session après la porte garde la porte faite', () => {
    const r = runDeEtat(egl33({ corrections: undefined }), signaux)!;
    expect(porte(r).etat).toBe('fait');
  });
});
