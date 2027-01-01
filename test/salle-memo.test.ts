// L1347 (critère de coût) : ce que la salle garde d'une composition à l'autre, et quand elle cesse de le garder. Les lignes ont la forme de celles de
// test/fixtures/salle-11-12/moteur.log.
import { describe, expect, it } from 'vitest';
import { auxNomsConnus, parType } from '../src/salle/salle-evenements.js';
import { suiviDesLignesDuJour } from '../src/salle/salle-memo.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { Evenement } from '../src/salle/salle-types.js';

process.env.TZ = 'Europe/Paris';
const T = new Date('2027-03-02T12:00:00'), plus = (min: number) => new Date(T.getTime() + min * 60_000);
const ligne = (h: string, lot = 'alpha:L1'): Evenement => ({ heure: new Date(`2027-03-${h}:00`).toISOString(), type: 'fini', machine: 'nord', lot, texte: h });
const panne: Evenement = { heure: T.toISOString(), type: 'source', machine: '', lot: '', texte: 'x.log illisible', panne: true };

describe('suiviDesLignesDuJour', () => {
  const salle = (lignes: Evenement[][]) => {
    const suivi = suiviDesLignesDuJour(), o = { lignes, pannes: [] as Evenement[], connus: ['alpha'], worktrees: new Map<string, string>(), maintenant: T };
    return (p: Partial<typeof o> = {}) => suivi({ ...o, ...p });
  };
  it('rien de changé : le même tableau', () => {
    const lire = salle([[ligne('02T11:00')]]);
    const avant = lire();
    expect(lire({ maintenant: plus(1) })).toBe(avant);
  });
  it('une lecture neuve, une panne, un worktree de plus : recomptées', () => {
    const lignes = [[ligne('02T11:00', 'wt:L1')]], lire = salle(lignes);
    expect(lire().map((e) => e.lot)).toEqual(['wt:L1']);
    expect(lire({ worktrees: new Map([['wt', 'alpha']]) }).map((e) => e.lot)).toEqual(['alpha:L1']);
    expect(lire({ pannes: [panne] })).toHaveLength(2);
    expect(lire({ lignes: [lignes[0]!, [ligne('02T11:30')]] })).toHaveLength(2);
  });
  it('une ligne sort quand elle a plus de 24 h, même sans rien de neuf ; l’horloge qui recule la rend', () => {
    const lire = salle([[ligne('01T12:01'), ligne('02T11:00')]]);
    expect(lire()).toHaveLength(2);
    expect(lire({ maintenant: plus(1) })).toHaveLength(2);
    expect(lire({ maintenant: plus(2) })).toHaveLength(1);
    expect(lire({ maintenant: plus(1) })).toHaveLength(2);
  });
  it('la même ligne lue ici et par une autre machine : une fois', () => {
    expect(salle([[ligne('02T11:00')], [ligne('02T11:00')]])()).toHaveLength(1);
  });
});

describe('parType', () => {
  it('un type n’est calculé qu’une fois ; deux types voisins restent distincts, même au-delà de 1000 types', () => {
    const vus: string[] = [], mot = parType((type) => { vus.push(type); return type.toUpperCase(); });
    expect(['revue', 'revue-auto', 'revue', '__proto__', 'constructor'].map(mot)).toEqual(['REVUE', 'REVUE-AUTO', 'REVUE', '__PROTO__', 'CONSTRUCTOR']);
    expect(vus).toEqual(['revue', 'revue-auto', '__proto__', 'constructor']);
    for (let i = 0; i < 2100; i++) expect(mot(`t${i}`)).toBe(`T${i}`);
    expect(mot('revue')).toBe('REVUE');
  });
});

describe('auxNomsConnus', () => {
  it('la même ligne garde le même objet tant que les noms sont les mêmes, et suit un nom neuf', () => {
    const e = ligne('02T11:00', 'wt:L1'), wt = new Map([['wt', 'alpha']]);
    const un = auxNomsConnus(['alpha'], wt)(e);
    expect(un.lot).toBe('alpha:L1');
    expect(auxNomsConnus(['alpha'], new Map(wt))(e)).toBe(un);
    expect(auxNomsConnus(['alpha'], new Map())(e).lot).toBe('wt:L1');
  });
});

describe('lireJournal d’une lecture à l’autre', () => {
  const lire = (texte: string, connues?: Parameters<typeof lireJournal>[1]['connues'], t = T) => lireJournal(texte, { maintenant: t, ...(connues ? { connues } : {}) });
  const A = '2027-03-02 10:00 FINI nord alpha:L1 : a\n', B = '2027-03-02 10:01 FINI nord alpha:L2 : b\n';
  it('une ligne ajoutée laisse aux autres le même objet, et rend ce que rend une lecture neuve', () => {
    const connues = new Map(), un = lire(A, connues), deux = lire(A + B, connues);
    expect(deux[0]).toBe(un[0]);
    expect(deux).toEqual(lire(A + B));
  });
  it('les lignes identiques gardent leur rang, les lignes de date et les heures seules leur jour', () => {
    const connues = new Map(), debut = `${A}${A}# 2027-03-01\n10:00\tfini\tnord\talpha:L3\tc\n`, fin = `${A}09:00\tfini\tnord\talpha:L3\td\n`;
    lire(debut, connues);
    const lues = lire(debut + fin, connues);
    expect(lues).toEqual(lire(debut + fin));
    expect(lues.map((e) => e.fois)).toEqual([undefined, 2, undefined, 3, undefined]);
  });
  it('une heure seule est redatée à chaque lecture ; une ligne sortie du journal n’est plus gardée', () => {
    const connues = new Map(), heure = '10:00\tfini\tnord\talpha:L1\ta\n';
    expect(lire(heure, connues)[0]!.heure).not.toBe(lire(heure, connues, plus(24 * 60))[0]!.heure);
    lire(A, connues);
    lire(B, connues);
    expect([...connues.keys()]).toEqual([B.trim()]);
  });
});
