// Les chiffres du jour (src/salle/salle-chiffres.ts) : un lot intégré se compte une fois. Lignes de la forme de test/fixtures/salle-11-12/moteur.log.
process.env.TZ = 'Europe/Paris';
import { describe, expect, it } from 'vitest';
import { chiffresDeLaSalle } from '../src/salle/salle-chiffres.js';
import { lireJournal } from '../src/salle/salle-sources.js';

const T = new Date('2026-12-30T15:00:00');
/** Une ligne à colonnes : la seule forme où un lot s'écrit sans son projet. */
const integre = (h: string, lot: string) => `${new Date(`2026-12-30T${h}:00`).toISOString()}\tINTÉGRÉ\t\t${lot}\tclos`;
/** Le nombre d'intégrés du jour, chaque source par son texte. */
const integres = (...sources: string[][]) => chiffresDeLaSalle({ maintenant: T, connus: ['alpha', 'beta'],
  lectures: sources.map((l, i) => ({ evs: lireJournal(`${l.join('\n')}\n`, { maintenant: T, source: `s${i}` }), tronque: false })) }).integres.n;

describe('L1323 : un lot n’est pas compté deux fois', () => {
  it('écrit sans son projet dans une source et avec dans l’autre : une fois, dans les deux ordres', () => {
    expect(integres([integre('10:00', 'alpha:L1')], [integre('10:01', 'L1')])).toBe(1);
    expect(integres([integre('10:00', 'L1')], [integre('10:01', 'alpha:L1')])).toBe(1);
  });
  it('le même numéro dans deux projets : deux lots ; un lot que seule une ligne sans projet nomme compte', () => {
    expect(integres([integre('10:00', 'alpha:L1'), integre('10:00', 'beta:L1')])).toBe(2);
    expect(integres([integre('10:00', 'alpha:L1')], [integre('10:01', 'L2')])).toBe(2);
  });
});
