import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SortieJugee } from '../src/bench/juges.js';

/** L1089 : les deux témoins de calibrage tenus pour les sorties 1..n (la base « non », la solution de référence « oui »). */
export const temoinsTenus = (n: number): Record<'vide' | 'reference', SortieJugee[]> => {
  const l = (verdict: 'oui' | 'non') => Array.from({ length: n }, (_, j) => ({ i: j + 1, k: 1, sortie: `S${j + 1}`, verdict, preuve: `témoin ${verdict}` }));
  return { vide: l('non'), reference: l('oui') };
};

/** L1089 (seconde revue) : la séquence `id` de la racine `r`, la plus petite qui se charge, sans sortie attendue (donc sans témoins).
 * Un dossier vide sous `sequences/` ne se charge pas, et aucun vert d'une séquence qui ne se charge plus ne compte pour la garde. */
export function sequenceSansSortie(r: string, id: string): void {
  const d = join(r, 'sequences', id), s = join(r, 'secrets', 'sequences', id);
  for (const x of [join(d, 'e1'), s]) mkdirSync(x, { recursive: true });
  writeFileSync(join(d, 'e1', 'demande.md'), 'x');
  writeFileSync(join(d, 'sequence.yaml'), `projet: p\nsource: ${r}\nbase: main\ninstall: "true"\ntests: "true"\nsuite_projet: { vitest_json: x <sortie>, build: "true" }
etapes:\n  - { k: 1, lot: L1, demande: e1/demande.md, pieces: [], taille: retouche }\n`);
  for (const f of ['c1.ts', 'reg.ts']) writeFileSync(join(s, f), 'x');
  writeFileSync(join(s, 'sequence-secrets.yaml'), 'caches:\n  1: { fichiers: [c1.ts], commande: v1 }\nregression: { a_partir_de: 1, fichiers: [reg.ts], commande: vr }\n');
}
