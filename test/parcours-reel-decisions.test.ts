import { describe, expect, it } from 'vitest';

import { humanDecisions } from '../src/orchestrate/decisions.js';

import type { Lot } from '../src/plan.js';
const lot = (id: string, notes: { date: string; text: string }[], parent?: string): Lot => ({ id, parent, notes, title: id, status: 'todo', estimate: 1, quickwin: false, visible: false, after: [], tasks: [] }) as unknown as Lot;

describe('décisions de l\'humain dans le brief (L344)', () => {
  const decision = { date: '2026-10-22', text: 'décision de Sylvain (22-10) : « champs exclus » veut dire les champs qu\'on ne remplit pas, pas ceux qu\'on retire.' };

  it('R5 — les décisions de l\'humain sont extraites des notes du lot, avec leur date et leur texte cités', () => {
    const l = lot('L9', [{ date: '2026-10-20', text: 'revue de la vague : 2 mineurs' }, decision]);
    expect(humanDecisions(l)).toEqual([{ lot: 'L9', date: '2026-10-22', text: decision.text }]);
  });

  it('R6 — celles du lot parent comptent aussi, le parent d\'abord, chaque décision nommant son lot', () => {
    const parent = lot('P1', [{ date: '2026-10-01', text: 'Sylvain a tranché : pas de migration automatique' }]);
    const l = lot('L9', [decision], 'P1');
    expect(humanDecisions(l, parent).map((d) => `${d.lot} ${d.date}`)).toEqual(['P1 2026-10-01', 'L9 2026-10-22']);
  });

  it('R7 — une note sans décision de l\'humain (revue, mesure, relevé) n\'est pas reprise', () => {
    const l = lot('L9', [{ date: '2026-10-20', text: 'revue de la vague 2026-10-20 : conforme' }, { date: '2026-10-21', text: 'Relevé : 12 lots sur 30' }]);
    expect(humanDecisions(l)).toEqual([]);
  });

  it('R11 — une note très longue est coupée, le début (la décision) reste', () => {
    const long = `décision de Sylvain : ${'x'.repeat(5000)}`;
    const [d] = humanDecisions(lot('L9', [{ date: '2026-10-22', text: long }]));
    expect(d!.text.length).toBeLessThan(1700);
    expect(d!.text.startsWith('décision de Sylvain')).toBe(true);
  });

  it('R13 — un mineur de revue noté par le programme (« Revue de la fiche — mineur : ») n\'est pas une décision, même « validé par le lead »', () => {
    const l = lot('L9', [{ date: '2026-10-24', text: 'Revue de la fiche — mineur : docs/specs/x/fiche.yaml:12 — libellé validé par le lead à reformuler' }, decision]);
    expect(humanDecisions(l).map((d) => d.text)).toEqual([decision.text]);
  });

  it('R14 — « titre remplacé : « … » » cite l\'ancien titre, périmé : ce n\'est pas une décision', () => {
    const l = lot('L9', [{ date: '2026-10-24', text: 'titre remplacé : « champs exclus selon la décision de Sylvain »' }, decision]);
    expect(humanDecisions(l).map((d) => d.text)).toEqual([decision.text]);
  });

  it('R15 — « remis en attente » (avec ou sans raison) n\'est pas une décision', () => {
    const l = lot('L9', [{ date: '2026-10-24', text: 'remis en attente : le lead demande de livrer L8 d\'abord' }, { date: '2026-10-24', text: 'remis en attente' }, decision]);
    expect(humanDecisions(l).map((d) => d.text)).toEqual([decision.text]);
  });

  it('R16 — « abandonné : … » n\'est pas une décision', () => {
    const l = lot('L9', [{ date: '2026-10-24', text: 'abandonné : Sylvain a refusé la migration, lot sans objet' }, decision]);
    expect(humanDecisions(l).map((d) => d.text)).toEqual([decision.text]);
  });

  it('R17 — les notes posées sur une sous-tâche portent le préfixe « [Lnn/tn] » : « abandonné : », « remis en attente » et « titre remplacé : » restent écartés', () => {
    const l = lot('L9', [
      { date: '2026-10-24', text: '[L9/t1] abandonné : Sylvain a refusé la migration, sous-tâche sans objet' },
      { date: '2026-10-24', text: '[L9/t2] remis en attente : le lead demande de livrer L8 d\'abord' },
      { date: '2026-10-24', text: '[L9/t3] titre remplacé : « champs exclus selon la décision de Sylvain »' },
      decision,
    ]);
    expect(humanDecisions(l).map((d) => d.text)).toEqual([decision.text]);
  });
});
