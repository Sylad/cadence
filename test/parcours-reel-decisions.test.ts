import { describe, expect, it } from 'vitest';

import { isProgramNote } from '../src/orchestrate/decisions.js';

// L852 (retrait des vagues R3) : humanDecisions (décisions du brief de vague) est parti avec les vagues ; reste isProgramNote, qui reconnaît les notes
// écrites par le programme (lues par cadence ref coverage).
describe('décisions de l\'humain dans le brief (L344)', () => {
  const decision = 'décision de Sylvain (22-10) : « champs exclus » veut dire les champs qu\'on ne remplit pas, pas ceux qu\'on retire.';

  it('R13 — un mineur de revue noté par le programme (« Revue de la fiche — mineur : ») est une note du programme, même « validé par le lead »', () => {
    expect(isProgramNote('Revue de la fiche — mineur : docs/specs/x/fiche.yaml:12 — libellé validé par le lead à reformuler')).toBe(true);
    expect(isProgramNote(decision)).toBe(false);
  });
});
