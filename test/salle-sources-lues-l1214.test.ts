// L1214 (porte complète rouge, salle-moteur-l1126 « sous 2 % d'un cœur » : 215 à 263 ms de processeur en 10 s) : la salle au repos relisait et
// redatait toutes les 2 s le journal entier de ses sources, même inchangé, et redatait chaque ligne du fil pour les compteurs du jour. Le serveur
// garde désormais les lignes d'une source tant que son fichier ne change pas (SourcesLues) ; ce que voit la salle ne change pas.
import { appendFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compteursDuJour } from '../src/salle/salle-evenements.js';
import { lireSources, type SourcesLues } from '../src/salle/salle-sources.js';
import type { Evenement } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';

const journal = (texte: string, modifie: Date) => {
  const f = join(realpathSync(tempDir()), 'moteur.tsv');
  writeFileSync(f, texte);
  utimesSync(f, modifie, modifie);
  return f;
};
const T = new Date('2026-12-17T15:00:00');

describe('L1214 : la ligne d’une source inchangée est lue une fois', () => {
  it('fichier inchangé : les mêmes événements, sans relecture ; une ligne ajoutée : relu', () => {
    const f = journal('14:20\tlance\ttour\ta:L1\tpremier\n', new Date('2026-12-17T14:30:00')), lues: SourcesLues = new Map();
    const a = lireSources([{ fichier: f }], T, new Map(), lues), b = lireSources([{ fichier: f }], new Date(T.getTime() + 2_000), new Map(), lues);
    expect(a.map((e) => e.texte)).toEqual(['premier']);
    expect(b[0]).toBe(a[0]); // gardé, pas relu
    appendFileSync(f, '14:40\tlance\ttour\ta:L2\tsecond\n');
    utimesSync(f, new Date('2026-12-17T14:40:00'), new Date('2026-12-17T14:40:00'));
    expect(lireSources([{ fichier: f }], T, new Map(), lues).map((e) => e.texte)).toEqual(['premier', 'second']);
  });

  it('même taille, autre date de modification : relu (une réécriture de même longueur n’est pas confondue)', () => {
    const f = journal('14:20\tlance\ttour\ta:L1\tpremier\n', new Date('2026-12-17T14:30:00')), lues: SourcesLues = new Map();
    lireSources([{ fichier: f }], T, new Map(), lues);
    writeFileSync(f, '14:21\tlance\ttour\ta:L1\tpremieR\n');
    utimesSync(f, new Date('2026-12-17T14:31:00'), new Date('2026-12-17T14:31:00'));
    expect(lireSources([{ fichier: f }], T, new Map(), lues).map((e) => e.texte)).toEqual(['premieR']);
  });

  it('un fichier daté après maintenant n’est pas gardé : ses heures seules se datent à maintenant, qui avance', () => {
    const f = journal('23:58\tlance\ttour\ta:L1\tveille\n', new Date('2026-12-18T09:00:00')), lues: SourcesLues = new Map();
    const avant = lireSources([{ fichier: f }], new Date('2026-12-17T23:59:00'), new Map(), lues);
    expect(lues.size).toBe(0);
    const apres = lireSources([{ fichier: f }], new Date('2026-12-18T00:30:00'), new Map(), lues);
    expect(new Date(avant[0]!.heure).getDate()).toBe(17);
    expect(new Date(apres[0]!.heure).getDate()).toBe(17); // la dernière fois qu'il a été 23 h 58, vu de 00 h 30 le 18
    expect(apres[0]).not.toBe(avant[0]);
  });

  it('deux noms pour un même fichier : chacun garde ses lignes, sous son nom', () => {
    const f = journal('14:20\tlance\ttour\ta:L1\tpremier\n', new Date('2026-12-17T14:30:00')), lues: SourcesLues = new Map();
    const evs = lireSources([{ fichier: f, nom: 'un' }, { fichier: f, nom: 'deux' }], T, new Map(), lues);
    expect(lireSources([{ fichier: f, nom: 'un' }, { fichier: f, nom: 'deux' }], T, new Map(), lues).map((e) => e.source)).toEqual(evs.map((e) => e.source));
    expect(evs.map((e) => e.source)).toEqual(['un', 'deux']);
  });

  it('une source devenue illisible est dite en panne, même lue avant', () => {
    const f = journal('14:20\tlance\ttour\ta:L1\tpremier\n', new Date('2026-12-17T14:30:00')), lues: SourcesLues = new Map();
    lireSources([{ fichier: f }], T, new Map(), lues);
    expect(lireSources([{ fichier: `${f}.absent` }], T, new Map(), lues).map((e) => !!e.panne)).toEqual([true]);
  });
});

describe('L1214 : le jour des compteurs, borné de minuit à minuit (heure locale)', () => {
  const ligne = (heure: Date, lot: string): Evenement => ({ heure: heure.toISOString(), type: 'lance', machine: 'tour', lot, texte: 'x' });
  it('23 h 59 59 la veille et minuit le lendemain hors du jour ; minuit pile et 23 h 59 59,999 dedans', () => {
    const evs = [ligne(new Date('2026-12-16T23:59:59'), 'a:L1'), ligne(new Date('2026-12-17T00:00:00'), 'a:L2'),
      ligne(new Date('2026-12-17T23:59:59.999'), 'a:L3'), ligne(new Date('2026-12-18T00:00:00'), 'a:L4')];
    expect(compteursDuJour([], evs, T).lances).toBe(2);
    expect(compteursDuJour([], [{ ...evs[1]!, heure: 'pas une heure' }], T).lances).toBe(0);
  });
});
