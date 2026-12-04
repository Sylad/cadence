// L1054, mineurs de la revue de L1052 : 1) le motif d/** rend aussi les dossiers, qui ne sont plus développés une 2e fois (liste et compte par pièce sans doublon) ;
// 2) un motif (lot/**/*.md) qui traverse un sous-dossier illisible ne l'omet plus en silence : refusé, le message dit chmod u+rx, comme lot/**.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BORNE_FICHIERS, fichiersDePiece, piecesALire } from '../../scripts/pieces-run.mjs';
import { dossierTemp } from './temp.js';

const tels = (p: string) => p;
const aRendre: string[] = [];
afterEach(() => { for (const d of aRendre.splice(0)) chmodSync(d, 0o700); });

describe('L1054 — pièce motif : doublons et sous-dossier illisible', () => {
  it('1) d/** : chaque fichier une seule fois, dans la liste et dans le compte par pièce', () => {
    const d = join(dossierTemp('pieces-'), 'lot');
    mkdirSync(join(d, 'sous', 'bas'), { recursive: true });
    for (const f of ['a.md', 'sous/b.md', 'sous/bas/c.md']) writeFileSync(join(d, f), 'x');
    const attendus = ['a.md', 'sous/b.md', 'sous/bas/c.md'].map((f) => join(d, f));
    expect(fichiersDePiece(`${d}/**`)).toEqual({ fichiers: attendus });
    expect(piecesALire([`${d}/**`], tels)).toEqual(attendus);
  });

  it('1) d/** au-delà de la borne : le compte par pièce est celui des fichiers, pas gonflé par les dossiers', () => {
    const r = dossierTemp('pieces-'), d = join(r, 'gros');
    mkdirSync(join(d, 'sous'), { recursive: true });
    for (let i = 0; i <= BORNE_FICHIERS; i++) writeFileSync(join(d, 'sous', `f${String(i).padStart(3, '0')}.md`), 'x');
    expect(() => piecesALire([`${d}/**`], tels)).toThrow(`${BORNE_FICHIERS + 1} fichiers à lire, plus que la borne de ${BORNE_FICHIERS} (${d}/** : ${BORNE_FICHIERS + 1})`);
  });

  it('2) lot/**/*.md avec un sous-dossier illisible : refusé, le message nomme le sous-dossier et dit chmod u+rx, comme lot/**', () => {
    const d = join(dossierTemp('pieces-'), 'lot'), ferme = join(d, 'ferme');
    mkdirSync(ferme, { recursive: true }); writeFileSync(join(d, 'a.md'), 'a'); writeFileSync(join(ferme, 'b.md'), 'b');
    chmodSync(ferme, 0); aRendre.push(ferme);
    expect(() => piecesALire([`${d}/**`], tels)).toThrow(`illisible (${ferme} : EACCES)`);
    expect(() => piecesALire([`${d}/**/*.md`], tels))
      .toThrow(`pièce refusée : ${d}/**/*.md : illisible (${ferme} : EACCES) ; le motif ne peut rien y trouver : chmod u+rx ${ferme} ou retirer la pièce`);
    expect(() => piecesALire([`${d}/*/*.md`], tels)).toThrow(`illisible (${ferme} : EACCES)`);
  });

  it('2) un motif dont les dossiers traversés sont lisibles passe ; un fichier rendu par le motif des dossiers n\'est pas pris pour un dossier', () => {
    const d = join(dossierTemp('pieces-'), 'lot');
    mkdirSync(join(d, 'sous'), { recursive: true }); writeFileSync(join(d, 'a.md'), 'a'); writeFileSync(join(d, 'sous', 'b.md'), 'b');
    chmodSync(join(d, 'a.md'), 0o600);
    expect(piecesALire([`${d}/*/*.md`], tels)).toEqual([join(d, 'sous', 'b.md')]);
    expect(piecesALire([`${d}/**/*.md`], tels)).toEqual([join(d, 'a.md'), join(d, 'sous', 'b.md')]);
  });
});
