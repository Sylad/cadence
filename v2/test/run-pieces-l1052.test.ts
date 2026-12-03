// L1052, suite de L1042 (revues Claude et Codex de L1042 r2, 03-12) : une pièce dossier (ou motif) développée en ses fichiers
// 1) écarte les entrées cachées (.git…) et 2) les binaires que Read ne lit pas (zip, webm…), images et PDF gardés ;
// 3) le total des fichiers à lire est borné, avec un message qui dit quoi faire ;
// 4) un dossier listable dont les entrées sont inaccessibles (chmod 600) et 5) un motif sur un dossier illisible sont refusés par un message qui dit quoi faire.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { BORNE_FICHIERS, piecesALire } from '../../scripts/pieces-run.mjs';
import { depot, fauxClaude } from './run-outils.js';
import { dossierTemp } from './temp.js';

const tels = (p: string) => p;
const aRendre: string[] = [];
afterEach(() => { for (const d of aRendre.splice(0)) chmodSync(d, 0o700); }); // le nettoyage des dossiers temporaires doit pouvoir y entrer

describe('L1052 — pièce dossier développée', () => {
  it('1) entrées cachées écartées (.git, .env, dossier caché), dans un dossier comme par un motif', () => {
    const r = dossierTemp('pieces-'), d = join(r, 'lot');
    mkdirSync(join(d, '.git', 'objects'), { recursive: true }); mkdirSync(join(d, 'sous', '.cache'), { recursive: true });
    writeFileSync(join(d, '.git', 'HEAD'), 'ref'); writeFileSync(join(d, '.git', 'objects', 'x'), 'o'); writeFileSync(join(d, '.env'), 'S=1');
    writeFileSync(join(d, 'sous', '.cache', 'c.md'), 'c'); writeFileSync(join(d, 'a.md'), 'a'); writeFileSync(join(d, 'sous', 'b.md'), 'b');
    const attendus = [join(d, 'a.md'), join(d, 'sous', 'b.md')];
    expect(piecesALire([d], tels)).toEqual(attendus);
    expect(piecesALire([`${d}/*`], tels)).toEqual(attendus);
  });

  it('2) binaires que Read ne lit pas écartés (zip, webm, octet nul sans extension connue) ; texte, images et PDF gardés ; fichier nommé gardé', () => {
    const r = dossierTemp('pieces-'), d = join(r, 'captures');
    mkdirSync(d);
    writeFileSync(join(d, 'archive.zip'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]));
    writeFileSync(join(d, 'video.webm'), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00]));
    writeFileSync(join(d, 'trace.dat'), Buffer.from([0x41, 0x00, 0x42]));
    writeFileSync(join(d, 'ecran.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]));
    writeFileSync(join(d, 'rapport.pdf'), Buffer.from('%PDF-1.7\n\0'));
    writeFileSync(join(d, 'notes.md'), 'n\n');
    const gardes = ['ecran.png', 'notes.md', 'rapport.pdf'].map((f) => join(d, f));
    expect(piecesALire([d], tels)).toEqual(gardes);
    expect(piecesALire([`${d}/*`], tels)).toEqual(gardes);
    expect(piecesALire([join(d, 'trace.dat')], tels)).toEqual([join(d, 'trace.dat')]); // nommé : la décision est à celui qui le donne
  });

  it('1-2) dossier sans rien de lisible par Read (cachés et binaires seuls) : refusé, le message dit ce qui a été écarté', () => {
    const r = dossierTemp('pieces-'), d = join(r, 'vrac');
    mkdirSync(join(d, '.git'), { recursive: true }); writeFileSync(join(d, '.git', 'HEAD'), 'ref'); writeFileSync(join(d, 'v.webm'), 'x');
    expect(() => piecesALire([d], tels)).toThrow(`pièce refusée : ${d} : aucun fichier lisible par Read (2 écarté(s) : fichiers cachés ou binaires)`);
  });

  it('3) nombre de fichiers borné : la borne passe, un de plus est refusé avec le compte par pièce et quoi faire, rien de lancé', async () => {
    const repo = depot(), r = dossierTemp('pieces-'), d = join(r, 'gros');
    mkdirSync(d);
    for (let i = 0; i < BORNE_FICHIERS; i++) writeFileSync(join(d, `f${String(i).padStart(3, '0')}.md`), 'x');
    expect(piecesALire([d], tels)).toHaveLength(BORNE_FICHIERS);
    const encore = join(r, 'encore.md'); writeFileSync(encore, 'x');
    const attendu = `cadence run : ${BORNE_FICHIERS + 1} fichiers à lire, plus que la borne de ${BORNE_FICHIERS} (${d} : ${BORNE_FICHIERS}, ${encore} : 1) ; `
      + 'nommer les fichiers utiles, un sous-dossier ou un motif plus étroit, rien n\'est lancé';
    expect(() => piecesALire([d, encore], tels)).toThrow(attendu);
    const sortie: string[] = [], appels: unknown[] = [];
    const io = { cwd: repo, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) };
    const code = await cmdRun(['travaille', '--piece', d, '--piece', encore], io, fauxClaude([], appels as never));
    expect(code).not.toBe(0);
    expect(sortie.join('\n')).toContain(attendu);
    expect(appels).toHaveLength(0);
  });

  it('4) dossier listable mais entrées inaccessibles (chmod 600) : refusé, le message nomme le dossier et dit chmod u+x', () => {
    const r = dossierTemp('pieces-'), d = join(r, 'l600');
    mkdirSync(d); writeFileSync(join(d, 'a.md'), 'a');
    chmodSync(d, 0o600); aRendre.push(d);
    expect(() => piecesALire([d], tels))
      .toThrow(`pièce refusée : ${d} : illisible (${d} : listable mais ses entrées sont inaccessibles, EACCES) ; chmod u+x ${d} ou retirer la pièce`);
  });

  it('5) motif sur un dossier illisible : refusé comme illisible (pas « aucun fichier »), le message dit chmod u+rx', () => {
    const r = dossierTemp('pieces-'), d = join(r, 'ferme');
    mkdirSync(d); writeFileSync(join(d, 'a.md'), 'a');
    chmodSync(d, 0); aRendre.push(d);
    const err = (() => { try { piecesALire([`${d}/*.md`], tels); return ''; } catch (e) { return (e as Error).message; } })();
    expect(err).toContain(`pièce refusée : ${d}/*.md : illisible (${d} : EACCES) ; le motif ne peut rien y trouver : chmod u+rx ${d} ou retirer la pièce`);
    expect(err).not.toContain('ne désigne aucun fichier');
  });
});
