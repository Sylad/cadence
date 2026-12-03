// L1042 : cadence run refuse au lancement une pièce que le hook de lecture obligatoire (v2/hooks/lecture-obligatoire.mjs) ne pourra jamais voir lue :
// chemin absent, dossier vide, motif glob qui ne désigne aucun fichier, fichier ou dossier illisible. Vécu 03-12 (L1032) : `--piece .../cadence-L1032/*`
// sur un dossier vide armait le hook sur une lecture impossible, et le run restait bloqué avant toute écriture (2,23 $ perdus).
// 2e passe (revues Claude + Codex) : le hook ne compte que le Read d'un chemin exact ; un dossier (récursif) ou un motif est donc développé ICI en sa liste
// de fichiers, seule transmise au hook (CADENCE_PIECES) et dite dans la ligne de lancement. Appelé par v2/src/run (aiguillage.ts), avant le worktree et
// avant --fond. Hors de v2/src : le noyau est à son budget de lignes (v2/budget.json).
import { accessSync, constants, existsSync, globSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

class Illisible extends Error {}
const QUOI_FAIRE = 'rétablir l\'accès (chmod, chown) ou retirer la pièce';
/** Lève Illisible sur un accès refusé (EACCES, EPERM) ; laisse passer les autres erreurs. */
function acces(f, lire) {
  try { return lire(); } catch (e) {
    if (e?.code === 'EACCES' || e?.code === 'EPERM') throw new Illisible(`illisible (${f} : ${e.code}) ; ${QUOI_FAIRE}`);
    throw e;
  }
}

/** Fichiers sous `c` (fichier : lui-même ; dossier : tous ses fichiers, sous-dossiers compris, triés), chacun lisible ; `vus` : dossiers déjà parcourus (liens en boucle). */
function fichiersSous(c, vus = new Set()) {
  const s = statSync(c, { throwIfNoEntry: false });
  if (!s) return [];
  if (!s.isDirectory()) { acces(c, () => accessSync(c, constants.R_OK)); return [c]; }
  if (vus.has(`${s.dev}:${s.ino}`)) return [];
  vus.add(`${s.dev}:${s.ino}`);
  return acces(c, () => readdirSync(c)).sort().flatMap((e) => fichiersSous(join(c, e), vus));
}

/** Fichiers à lire pour la pièce de chemin absolu `c`, ou la raison du refus. Un motif (sans fichier de ce nom) : ses fichiers et ceux de ses dossiers. */
export function fichiersDePiece(c) {
  try {
    if (/[*?[]/.test(c) && !existsSync(c)) {
      const f = globSync(c).sort().flatMap((x) => fichiersSous(x));
      return f.length ? { fichiers: f } : { raison: 'le motif ne désigne aucun fichier' };
    }
    if (!statSync(c, { throwIfNoEntry: false })) return { raison: 'chemin introuvable' };
    const f = fichiersSous(c);
    return f.length ? { fichiers: f } : { raison: 'dossier vide' };
  } catch (e) {
    if (e instanceof Illisible) return { raison: e.message };
    throw e;
  }
}

/** Liste des fichiers que la session doit lire (sans doublon, dans l'ordre des pièces) ; lève sur la première pièce refusée, nommée telle que donnée,
 * et résolue (`resoudre` : chemin absolu de ce que la session lira) si elle diffère. */
export function piecesALire(pieces, resoudre) {
  const tous = [];
  for (const p of pieces) {
    const c = resoudre(p), r = fichiersDePiece(c);
    if (r.raison) throw new Error(`cadence run : pièce refusée : ${p}${c !== p ? ` (${c})` : ''} : ${r.raison} ; le hook de lecture attendrait une lecture impossible, rien n'est lancé`);
    for (const f of r.fichiers) if (!tous.includes(f)) tous.push(f);
  }
  return tous;
}
