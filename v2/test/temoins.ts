import type { SortieJugee } from '../src/bench/juges.js';

/** L1089 : les deux témoins de calibrage tenus pour les sorties 1..n (la base « non », la solution de référence « oui »). */
export const temoinsTenus = (n: number): Record<'vide' | 'reference', SortieJugee[]> => {
  const l = (verdict: 'oui' | 'non') => Array.from({ length: n }, (_, j) => ({ i: j + 1, k: 1, sortie: `S${j + 1}`, verdict, preuve: `témoin ${verdict}` }));
  return { vide: l('non'), reference: l('oui') };
};
