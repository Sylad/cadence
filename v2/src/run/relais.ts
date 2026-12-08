// L938 (D-45, piste 3) : relais par fichier. La ligne de fin d'un run est ce que lit le lead (notification d'un run --fond, journal) ; un détail long
// (une sortie de porte rouge, jusqu'à 4 000 caractères par commande) y entrait en entier, dans son contexte, à chaque run rendu. Au-delà de
// DETAIL_MAX caractères ou DETAIL_LIGNES lignes, la ligne de fin n'en garde que le début et nomme le fichier qui le porte en entier, à côté de l'état
// (`<run>.detail.txt`, retiré avec lui par --purger). L'état garde le détail entier (`detail`).
import { writeFileSync } from 'node:fs';

const DETAIL_MAX = 1500, DETAIL_LIGNES = 15, DEBUT = 8;
/** Le fichier qui porte le détail entier d'un run, à côté de son état. */
export const fichierDetail = (etat: string) => etat.replace(/\.json$/, '.detail.txt');

/** Ce que la ligne de fin dit du détail : vide sans détail, le détail entier s'il est court, sinon son début et le fichier écrit. */
export function relaiDuDetail(e: { detail: string; fichier: string }): string {
  if (!e.detail) return '';
  const lignes = e.detail.split('\n');
  if (e.detail.length <= DETAIL_MAX && lignes.length <= DETAIL_LIGNES) return `\n${e.detail}`;
  const f = fichierDetail(e.fichier);
  writeFileSync(f, `${e.detail}\n`);
  const debut = lignes.slice(0, DEBUT).map((l) => (l.length > 200 ? `${l.slice(0, 200)}…` : l));
  return `\n${debut.join('\n')}\n… détail entier (${lignes.length} lignes, ${e.detail.length} caractères) : ${f}`;
}
