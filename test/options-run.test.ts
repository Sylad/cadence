// Les options d'un lancement de `cadence run` (scripts/options-run.mjs), lues une par une puis mélangées aux mots de la demande.
import { describe, expect, it } from 'vitest';
import { optionsLancement } from '../scripts/options-run.mjs';

const VIDE = { pieces: [], mots: [], registres: [], taille: undefined, lot: undefined, avec: undefined, choix: undefined,
  sansPorte: false, complet: false, relire: false, sansIntegration: false, sansSpec: undefined };

describe('optionsLancement', () => {
  it('chaque option à valeur prend le mot suivant, rien ne passe dans la demande', () => {
    // Commandes de l'aide : AIDE_RUN (v2/src/run/cli.ts), AIDE_AVEC (scripts/echanges-ia.mjs).
    expect(optionsLancement(['ma demande', '--lot', 'L1', '--avec', 'L2,L3', '--avec', 'L4', '--piece', 'a.md', '--piece', 'b.png', '--taille', 'S',
      '--registre', 'D-141', '--modele', 'opus', '--sans-spec', 'correctif urgent'])).toEqual({ ...VIDE, mots: ['ma demande'], lot: 'L1', avec: 'L2,L3,L4',
      pieces: ['a.md', 'b.png'], taille: 'S', registres: ['D-141'], choix: 'opus', sansSpec: 'correctif urgent' });
  });

  it('une valeur manquante reste undefined ou vide, selon l option : cli.ts refuse alors l usage', () => {
    expect(optionsLancement(['--lot'])).toEqual(VIDE);
    expect(optionsLancement(['--taille'])).toEqual(VIDE);
    expect(optionsLancement(['--piece'])).toEqual({ ...VIDE, pieces: [undefined] });
    expect(optionsLancement(['--avec'])).toEqual({ ...VIDE, avec: '' });
    expect(optionsLancement(['--modele'])).toEqual({ ...VIDE, choix: '' });
    expect(optionsLancement(['--sans-spec'])).toEqual({ ...VIDE, sansSpec: '' });
    expect(optionsLancement(['--registre'])).toEqual({ ...VIDE, registres: [''] });
    expect(optionsLancement(['--registre', 'D-x'])).toEqual({ ...VIDE, registres: [''] });
  });

  it('drapeaux posés, options relues par cli.ts passées, option inconnue laissée dans les mots pour être refusée', () => {
    expect(optionsLancement(['--sans-porte', '--complet', '--relire', '--sans-integration', '--demande-humaine', '--fond', '--sans-maquette', '--hors-ordre', '--inconnue', 'x']))
      .toEqual({ ...VIDE, sansPorte: true, complet: true, relire: true, sansIntegration: true, registres: ['humaine'], mots: ['--inconnue', 'x'] });
  });
});
