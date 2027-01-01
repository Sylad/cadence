// L1347 : les champs `file`, `travaux` et `moteur` du complément (docs/salle.md, « Complement »), et l'âge au-delà duquel il n'est plus montré.
import { describe, expect, it } from 'vitest';
import { lireComplement, suiviDuComplement } from '../src/salle/salle-complement.js';
import type { VueSalle } from '../src/salle/salle-types.js';

describe('critère 4 : file, travaux, moteur', () => {
  it('bien formés, ils sont rendus tels quels', () => {
    const o = { file: { n: 42, lots: [{ lot: 'L1', projet: 'alpha', titre: 'Un' }] },
      travaux: [{ nom: 'Publication', detail: 'porte', machine: 'tour', debut: '2026-12-30T10:00:00Z', colonne: 'tests', places: 2 }],
      moteur: { etat: 'arrete', depuis: '2026-12-30T20:00:00Z', raison: 'nuit' } };
    expect(lireComplement(JSON.stringify(o))).toEqual({ donnees: o, ecartes: [] });
    expect(lireComplement('{"travaux":[],"file":{"n":0}}')).toEqual({ donnees: { travaux: [], file: { n: 0 } }, ecartes: [] });
  });
  it('absents ou null, rien n’est inventé', () => {
    expect(lireComplement('{}')).toEqual({ donnees: {}, ecartes: [] });
    expect(lireComplement('{"file":null,"travaux":null,"moteur":null}')).toEqual({ donnees: {}, ecartes: [] });
  });
  it('d’un mauvais type, le champ est écarté et dit, les autres restent', () => {
    const lu = lireComplement(JSON.stringify({ file: { n: '42', lots: [{ lot: 7, titre: 'Un' }, 'L2'] }, travaux: [{ nom: 'Banc', colonne: 'attente', places: 'deux', debut: 'hier' }],
      moteur: { etat: 'pause', raison: 'nuit' } }));
    expect(lu.donnees).toEqual({ file: { lots: [{ titre: 'Un' }] }, travaux: [{ nom: 'Banc' }], moteur: { raison: 'nuit' } });
    expect(lu.ecartes).toEqual(['file.n : nombre attendu', 'file.lots[0].lot : texte attendu', 'file.lots[1] : table attendue', 'travaux[0].debut : date ISO attendue',
      'travaux[0].colonne : code, tests, relecture ou correction attendu', 'travaux[0].places : nombre attendu', 'moteur.etat : marche ou arrete attendu']);
    expect(lireComplement('{"file":[],"travaux":{},"moteur":"arrete"}')).toEqual({ donnees: {}, ecartes: ['file : table attendue', 'travaux : liste attendue', 'moteur : table attendue'] });
    expect(lireComplement('{"file":{"lots":{}}}')).toEqual({ donnees: { file: {} }, ecartes: ['file.lots : liste attendue'] });
  });
});

describe('une donnée périmée', () => {
  const suivi = () => {
    let t = new Date('2026-12-30T12:00:00Z'), rend: () => Promise<string> = async () => '{"reste":3}';
    const s = suiviDuComplement({ commande: 'x', lire: () => rend(), env: {}, maintenant: () => t, recomposer: () => {}, estFerme: () => false });
    return { a: async (sec: number) => {
      t = new Date(Date.parse('2026-12-30T12:00:00Z') + sec * 1000);
      s.avec({} as VueSalle, t);
      await Promise.race([s.attendre(), new Promise((ok) => setTimeout(ok, 5))]);
      const c = s.avec({} as VueSalle, t).complement!;
      return [c.donnees?.reste ?? null, c.lu.slice(11, 19), c.echec ?? null];
    }, rendre: (f: () => Promise<string>) => { rend = f; } };
  };
  it('en échec, la dernière valeur reste 2 min, puis elle est absente ; son heure et la raison restent ; une lecture réussie la ramène', async () => {
    const s = suivi();
    expect(await s.a(0)).toEqual([3, '12:00:00', null]);
    s.rendre(async () => { throw new Error('code 1'); });
    expect(await s.a(31)).toEqual([3, '12:00:00', 'code 1']);
    expect(await s.a(120)).toEqual([3, '12:00:00', 'code 1']);
    expect(await s.a(121)).toEqual([null, '12:00:00', 'code 1']);
    s.rendre(async () => '{"reste":4}');
    expect(await s.a(160)).toEqual([4, '12:02:40', null]);
  });
  it('sans échec ni réponse (lecture qui ne finit pas), elle est absente au-delà de 2 min 30', async () => {
    const s = suivi();
    await s.a(0);
    s.rendre(() => new Promise(() => {}));
    expect([await s.a(150), await s.a(151)]).toEqual([[3, '12:00:00', null], [null, '12:00:00', null]]);
  });
});
