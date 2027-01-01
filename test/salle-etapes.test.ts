// L1347 (docs/salle.md, « Places ») : ce qu'un run rend de son état pour placer son lot. Les états ont la forme que cadence run écrit
// (v2/src/run/run.ts, `etapes` et `detail`), comme ceux de test/salle-helpers.ts.
import { describe, expect, it } from 'vitest';
import { runDeEtat, type EtatBrut } from '../src/salle/salle-etapes.js';

const MAINTENANT = new Date('2026-12-30T12:00:00Z');
const h = (x: string) => `2026-12-30T${x}:00.000Z`;
const run = (plus: Partial<EtatBrut>, vivant = true) => runDeEtat({ id: 'r1', repo: '/x/alpha', lot: 'L1', etat: 'en-cours', debut: h('11:00'), ...plus },
  { vivant, dernier: h('11:59'), maintenant: MAINTENANT, bloqueApresMin: 20, machine: 'tour' });

describe('critère 4 : les passages d’un run (P4)', () => {
  it('session, porte, session, porte : quatre passages dans l’ordre, chacun fini quand le suivant commence', () => {
    const r = run({ etapes: [{ nom: 'session', depuis: h('11:00') }, { nom: 'porte', depuis: h('11:20') }, { nom: 'session', depuis: h('11:30') }, { nom: 'porte', depuis: h('11:36') }] })!;
    expect(r.passages).toEqual([{ nom: 'Session', debut: h('11:00'), fin: h('11:20') }, { nom: 'Porte', debut: h('11:20'), fin: h('11:30') },
      { nom: 'Session', debut: h('11:30'), fin: h('11:36') }, { nom: 'Porte', debut: h('11:36') }]);
    expect(r.etapes.filter((e) => e.nom === 'Porte')).toHaveLength(1); // la chaîne de la page, elle, ne change pas
  });
  it('« fin » finit le dernier passage sans en être un ; une étape inconnue garde son nom ; sans étape notée, pas de passages', () => {
    expect(run({ etat: 'porte-rouge', etapes: [{ nom: 'session', depuis: h('11:00') }, { nom: 'relevé', depuis: h('11:10') }, { nom: 'fin', depuis: h('11:30') }] })!.passages)
      .toEqual([{ nom: 'Session', debut: h('11:00'), fin: h('11:10') }, { nom: 'relevé', debut: h('11:10'), fin: h('11:30') }]);
    expect(run({})).not.toHaveProperty('passages');
    expect(run({ etapes: [] })).not.toHaveProperty('passages');
  });
});

describe('la question entière (P5)', () => {
  it('4 000 signes au plus, toutes ses lignes ; `question` reste sa première ligne', () => {
    const r = run({ etat: 'attente', detail: '\nQuel port ?\n\n1. 4317\n2. 4318\n' })!;
    expect(r.questionEntiere).toBe('Quel port ?\n\n1. 4317\n2. 4318');
    expect(r.question).toMatch(/^Quel port \? \(question entière : /);
    expect(run({ etat: 'attente', detail: 'x'.repeat(4000) })!.questionEntiere).toHaveLength(4000);
    expect(run({ etat: 'attente', detail: 'x'.repeat(4001) })!.questionEntiere).toMatch(/^x{3999}…$/);
  });
  it('aucune pour un run qui ne pose pas de question, même si son état garde un texte', () => {
    for (const plus of [{}, { etat: 'quota', detail: 'x' }, { etat: 'sans-commit', detail: 'x' }, { etat: 'attente' }]) expect(run(plus)).not.toHaveProperty('questionEntiere');
  });
});

it('un run clos (cadence run --clore) qui posait une question n’est plus rendu (L1154)', () => {
  expect(run({ etat: 'attente', detail: 'Quel port ?' })).toMatchObject({ statut: 'attend' });
  expect(run({ etat: 'attente', detail: 'Quel port ?', clos: { le: h('11:50'), integre: false } })).toBeNull();
});
