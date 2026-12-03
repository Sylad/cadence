// L1042 : cadence run refuse au lancement une pièce que le hook de lecture obligatoire (v2/hooks/lecture-obligatoire.mjs) ne pourra jamais voir lue :
// chemin absent, dossier vide, motif glob qui ne désigne aucun fichier. Vécu 03-12 (L1032) : `--piece .../cadence-L1032/*` sur un dossier vide armait
// le hook sur une lecture impossible, et le run restait bloqué avant toute écriture (2,23 $ perdus). Appelé par v2/src/run (aiguillage.ts), avant le
// worktree et avant --fond. Hors de v2/src : le noyau est à son budget de lignes (v2/budget.json).
import { existsSync, globSync, readdirSync, statSync } from 'node:fs';

/** Raison du refus d'une pièce de chemin absolu `c`, ou null pour une pièce valide (fichier, dossier non vide, glob qui trouve un fichier). */
export function pieceIllisible(c) {
  if (/[*?[]/.test(c) && !existsSync(c)) {
    const fichiers = globSync(c).filter((x) => statSync(x, { throwIfNoEntry: false })?.isFile());
    return fichiers.length ? null : 'le motif ne désigne aucun fichier';
  }
  const s = statSync(c, { throwIfNoEntry: false });
  if (!s) return 'chemin introuvable';
  return s.isDirectory() && !readdirSync(c).length ? 'dossier vide' : null;
}

/** Lève sur la première pièce illisible, en la nommant telle que donnée, et résolue (`resoudre`) si elle diffère. */
export function refuserPiecesIllisibles(pieces, resoudre) {
  for (const p of pieces) {
    const c = resoudre(p), r = pieceIllisible(c);
    if (r) throw new Error(`cadence run : pièce refusée : ${p}${c !== p ? ` (${c})` : ''} : ${r} ; le hook de lecture attendrait une lecture impossible, rien n'est lancé`);
  }
}
