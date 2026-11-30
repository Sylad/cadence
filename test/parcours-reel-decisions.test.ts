import { describe, expect, it } from 'vitest';

import { humanDecisions } from '../src/orchestrate/decisions.js';

import type { Lot } from '../src/plan.js';
const lot = (id: string, notes: { date: string; text: string }[], parent?: string): Lot => ({ id, parent, notes, title: id, status: 'todo', estimate: 1, quickwin: false, visible: false, after: [], tasks: [] }) as unknown as Lot;

describe('décisions de l\'humain dans le brief (L344)', () => {
  const decision = { date: '2026-10-22', text: 'décision de Sylvain (22-10) : « champs exclus » veut dire les champs qu\'on ne remplit pas, pas ceux qu\'on retire.' };

  it('R13 — un mineur de revue noté par le programme (« Revue de la fiche — mineur : ») n\'est pas une décision, même « validé par le lead »', () => {
    const l = lot('L9', [{ date: '2026-10-24', text: 'Revue de la fiche — mineur : docs/specs/x/fiche.yaml:12 — libellé validé par le lead à reformuler' }, decision]);
    expect(humanDecisions(l).map((d) => d.text)).toEqual([decision.text]);
  });
});
