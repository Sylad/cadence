// L1347 : les dates qu'un journal ne peut pas porter, et le nom d'une source qui ne se lit plus. Les lignes ont la forme de celles de
// test/fixtures/salle-11-12/moteur.log ; le 29 février d'une année non bissextile est le cas vécu de L1323, la ligne dans le futur celui de L1152.
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lireEntieres, lireJournal, sansFutur, type SourcesLues } from '../src/salle/salle-sources.js';
import { tempDir } from './helpers.js';

process.env.TZ = 'Europe/Paris';
const T = new Date('2027-03-02T12:00:00');
const textes = (...lignes: string[]) => lireJournal(lignes.map((l) => `${l}\n`).join(''), { maintenant: T }).map((e) => e.texte);

describe('une date ou une heure impossible : la ligne est ignorée', () => {
  it.each([['2027-02-29 10:00', '2027-02-28 10:00'], ['2027-04-31 10:00', '2027-03-01 10:00'], ['2027-03-01 24:00', '2027-03-01 23:59'], ['2027-03-01 10:60', '2027-03-01 10:59'],
    ['2027-02-29T10:00:00Z', '2027-02-28T10:00:00Z'], ['2027-02-29T10:00:00+01:00', '2027-02-28T10:00:00+01:00']])('%s, pas %s', (fausse, vraie) => {
    expect(textes(`${fausse} FINI tour alpha:L1 : faux`, `${vraie} FINI tour alpha:L1 : vrai`)).toEqual(['vrai']);
  });
  it('avec des tabulations, et pour une heure seule', () => {
    expect(textes('2027-02-29 10:00\tfini\ttour\talpha:L1\tfaux', '25:00\tfini\ttour\talpha:L1\tfaux', '10:61\tfini\ttour\talpha:L1\tfaux', '10:00\tfini\ttour\talpha:L1\tvrai')).toEqual(['vrai']);
  });
  it('sous une ligne de date impossible, les heures ne prennent ni ce jour ni celui d’avant', () => {
    expect(textes('# 2027-02-28', '10:00\tfini\ttour\talpha:L1\ta', '# 2027-02-29', '11:00\tfini\ttour\talpha:L1\tb', '2027-03-01 09:00\tfini\ttour\talpha:L1\tc', '# 2027-03-01', '10:00\tfini\ttour\talpha:L1\td'))
      .toEqual(['a', 'c', 'd']);
  });
});

describe('lireEntieres', () => {
  const source = (texte: string, mtime = T) => {
    const d = tempDir(), fichier = join(d, 'moteur.log');
    mkdirSync(d, { recursive: true });
    writeFileSync(fichier, texte);
    utimesSync(fichier, mtime, mtime);
    return fichier;
  };
  it('une ligne datée à plus de 5 min dans le futur n’est pas lue, puis l’est quand son heure vient ; l’heure d’avance d’une horloge reste', () => {
    const fichier = source('2027-03-02 12:05 FINI tour alpha:L1 : à 5 min\n2027-03-02 12:06 FINI tour alpha:L2 : à 6 min\n'), lues: SourcesLues = new Map();
    const lus = (t: Date) => lireEntieres([{ fichier }], t, new Map(), lues).lectures[0]!.evs.map((e) => e.texte);
    expect(lus(T)).toEqual(['à 5 min']);
    expect(lus(new Date('2027-03-02T12:01:00'))).toEqual(['à 5 min', 'à 6 min']);
  });
  it('avec une ligne future, le même tableau revient tant que les mêmes lignes sont retenues, puis un autre quand son heure vient', () => {
    const evs = lireJournal('2026-12-30 17:00 FINI tour alpha:L1 : x\n2026-12-30 19:00 FINI tour alpha:L2 : x\n', { maintenant: new Date('2026-12-30T18:00:00') });
    const a = (h: string) => sansFutur(evs, new Date(`2026-12-30T${h}:00`));
    expect(a('18:00').map((e) => e.lot)).toEqual(['alpha:L1']);
    expect(a('18:30')).toBe(a('18:00'));
    expect([a('18:54').length, a('18:55').length, a('16:00').length, a('18:00').length]).toEqual([1, 2, 0, 1]);
  });
  it('sans ligne future, un fichier inchangé rend le même tableau (rien n’est recompté)', () => {
    const fichier = source('2027-03-02 11:00 FINI tour alpha:L1 : x\n'), lues: SourcesLues = new Map();
    const lus = () => lireEntieres([{ fichier }], T, new Map(), lues).lectures[0]!.evs;
    expect(lus()).toBe(lus());
  });
  it('la panne d’une source dit son nom', () => {
    const absent = join(tempDir(), 'absent.log');
    expect(lireEntieres([{ fichier: absent, nom: 'pré-lecture' }, { fichier: absent }], T).pannes.map((e) => [e.source, e.panne])).toEqual([['pré-lecture', true], ['moteur', true]]);
  });
});
