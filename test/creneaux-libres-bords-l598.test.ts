import { afterEach, describe, expect, it } from 'vitest';
import { both, reap } from './creneaux-libres-commun-l598.js';

afterEach(reap);

// L853 (retrait des vagues R4) : les bords des vagues (lanes, dépôts, plafonds de vague, vague morte) sont retirés avec leur calcul.
describe('L598 — bords de la formule unique des créneaux libres', () => {
  it('la même session du lead posée deux fois ne compte qu\'une fois', () => {
    const r = both(3, [{ label: 'qa', ttlMinutes: 30 }, { label: 'qa', ttlMinutes: 30 }]);
    expect(r).toEqual({ registre: 2, bande: 2 });
  });
  it('TTL négatif : échue, ne compte pas', () => {
    expect(both(3, [{ label: 'qa', ttlMinutes: -5 }])).toEqual({ registre: 3, bande: 3 });
  });
  it('L853 — une session du lead et un run s\'additionnent : plafond moins les deux', () => {
    expect(both(4, [{ label: 'qa', ttlMinutes: 30 }], [{}])).toEqual({ registre: 2, bande: 2 });
  });
  it('plafond machine 1, deux sessions : 0', () => {
    expect(both(1, [{ label: 'a', ttlMinutes: 30 }, { label: 'b', ttlMinutes: 30 }])).toEqual({ registre: 0, bande: 0 });
  });
});
