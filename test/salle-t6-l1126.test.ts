// L1126/t6 : la revue de la passe t5 (~/projects/developpeur/.cadence/revues/cadence-L1126_t5.md, 11-12 11 h 10).
// L1126/t8 (décision de Sylvain du 11-12 13 h 15) : les runs ne viennent plus que de l'état de chaque machine. Les tests de t6 sur les runs tirés
// du journal du moteur (jamais bloqués par le silence, les mots du moteur qui changent leur état, « run du moteur sans fin écrite », 48 h du
// journal par `--etat`) sont retirés avec ces comportements ; test/salle-t8-l1126.test.ts joue la règle qui les remplace (dont `--etat` : 24 h,
// toutes les lignes). Reste ici ce que t6 a établi pour un run lu : sa ligne repliée garde sa commande.
process.env.TZ = 'Europe/Paris';
import { expect, it } from 'vitest';
import type { RunSalle } from '../src/salle/salle-types.js';

const PAGE = '../templates/salle/';
const { etatsDeLaVue, ligneRepliee, titreReplies } = await import(`${PAGE}bord.mjs`);
const { abandonne } = await import(`${PAGE}disposition.mjs`);

const a = (hm: string, jour = 11) => new Date(`2026-12-${jour}T${hm}+01:00`);

it('L1126/t6 un run lu (un vrai run de cadence run) replié garde sa commande --clore et son texte ; en vol, il ne se replie jamais par l’âge', () => {
  const lu = { id: '20261210-1', projet: 'p', lot: 'L2', machine: 'tour', statut: 'bloque', raison: 'porte rouge', debut: a('08:00', 10).toISOString(),
    dernier: a('08:30', 10).toISOString(), etape: 'Porte', etapes: [], demande: '' } as RunSalle;
  const t = a('09:00').getTime(), e = etatsDeLaVue({ machines: [{ nom: 'tour', runs: [lu] }] }, t);
  expect(e.abandonnes.map((x: object) => ligneRepliee(x, t))).toEqual([{ texte: 'p:L2 sur tour, sans bouger depuis 24 h 30 — nettoyer :', commande: 'cadence run --clore 20261210-1' }]);
  expect([titreReplies(e.abandonnes), titreReplies([...e.abandonnes, { ...e.abandonnes[0], arrete: lu.dernier }]), titreReplies([])]).toEqual(['1 run abandonné', '2 runs arrêtés', '']);
  // les deux côtés de 24 h pour un bloqué ; en vol, jamais
  expect([abandonne(lu, a('08:29').getTime()), abandonne(lu, a('08:31').getTime()), abandonne({ ...lu, statut: 'vol' }, t)]).toEqual([false, true, false]);
});
