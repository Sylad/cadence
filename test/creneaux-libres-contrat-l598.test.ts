import { afterEach, describe, expect, it } from 'vitest';
import { both, reap } from './creneaux-libres-commun-l598.js';

// L598 (E1) : un seul calcul des créneaux libres. Le registre (`freeSlots`, lu par `orchestrate --status` et `lead tour`) et la bande
// (`freeSlots` de format.ts, nourrie par le collecteur Python) sont deux implémentations ; ce contrat les joue sur le MÊME registre :
// la prochaine divergence est une porte rouge, pas un constat du lead. Le montage (`both`) est dans creneaux-libres-commun-l598.ts.
// L853 (retrait des vagues R4) : les cas qui inscrivaient des vagues (R2 à R6b : lanes, dépôts, plafond commun, plafond inconnu, pid mort ou repris)
// sont retirés avec le calcul des vagues ; le contrat tient sur les sessions du lead et les runs.

afterEach(reap);

describe('L598 — le même chiffre de créneaux libres, du registre et de la bande', () => {
  it('R1 — rien d\'inscrit : les deux disent le plafond', () => {
    expect(both(3)).toEqual({ registre: 3, bande: 3 });
  });

  it('R7 — une session du lead prend un créneau, sauf échue : à l\'échéance elle le rend', () => {
    expect(both(3, [{ label: 'qa', ttlMinutes: 30 }])).toEqual({ registre: 2, bande: 2 });
    expect(both(3, [{ label: 'qa', ttlMinutes: 0 }])).toEqual({ registre: 3, bande: 3 });
  });

  it('R8 — jamais négatif : des sessions du lead et des runs qui tiennent plus que le plafond donnent 0', () => {
    expect(both(2, [{ label: 'qa', ttlMinutes: 30 }, { label: 'revue', ttlMinutes: 30 }], [{}])).toEqual({ registre: 0, bande: 0 });
  });
});
