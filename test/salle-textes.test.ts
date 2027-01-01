// L1347 (docs/salle.md, « Places ») : les formats et les coupes des textes que le serveur écrit pour la page. Les quatre raisons d'exemple sont celles
// de la fiche de la salle (§ 4.2), relevées dans un journal réel ; le nom du projet y est remplacé par alpha.
import { describe, expect, it } from 'vitest';
import { dureeDite, heureDite, heuresDites, raisonCourte, titreCourt, typo } from '../src/salle/salle-textes.js';

process.env.TZ = 'Europe/Paris';
const clair = (s: string) => s.replace(/\u00a0/g, ' ');

describe('raisonCourte', () => {
  it.each([
    ["la session n'a rien commité et laisse 30 fichier(s) non commité(s) : scripts/a.mjs", "n'a rien commité et laisse 30 fichiers non commités"],
    ['la session laisse 3 fichier(s) non commité(s) : scripts/a.mjs', 'laisse 3 fichiers non commités'],
    ['alpha : porte rouge au sha 811b941 — runs en vol : 2', 'porte rouge au sha 811b941'],
    ['push refusé au sha 94b1293 (détail : voir le journal)', 'push refusé au sha 94b1293'],
  ])('exemple de la fiche : %s', (recu, montre) => { expect(raisonCourte(recu, ['alpha'])).toBe(montre); });

  it.each([
    ['laisse 1 fichier(s) non commité(s)', 'laisse 1 fichier non commité'],
    ['laisse 0 fichier(s)', 'laisse 0 fichier'],
    ['3 essais, 1 porte(s)', '3 essais, 1 porte'],
    ['fichier(s) laissé(s)', 'fichiers laissés'],
  ])('« (s) » suit le dernier nombre écrit avant lui : %s', (recu, montre) => { expect(raisonCourte(recu)).toBe(montre); });

  it('le nom n’est ôté qu’en tête et suivi de « : » ; rc=N part après lui ; un nom voisin reste', () => {
    expect(raisonCourte('tour : rc=1 disque plein', ['alpha', 'tour'])).toBe('disque plein');
    expect(raisonCourte('alpha-web refusé', ['alpha'])).toBe('alpha-web refusé');
    expect(raisonCourte('refus de alpha', ['alpha'])).toBe('refus de alpha');
  });

  it('un « : » collé à son mot ne coupe pas ; précédé d’une espace, si', () => {
    expect(raisonCourte('port 127.0.0.1:4317 pris')).toBe('port 127.0.0.1:4317 pris');
    expect(raisonCourte('port pris : 4317')).toBe('port pris');
  });

  it('90 signes restent entiers ; 91 sont coupés au dernier mot entier, « … » compris dans les 90', () => {
    const mots = (n: number) => 'abcd '.repeat(40).slice(0, n - 1) + 'z';
    expect(raisonCourte(mots(90))).toBe(mots(90));
    const coupe = raisonCourte(mots(91));
    expect(coupe.length).toBeLessThanOrEqual(90);
    expect(coupe).toMatch(/ abcd…$/);
  });
});

describe('formats', () => {
  it('heures et durées, espaces insécables', () => {
    expect(heureDite('2026-12-31T13:05:59')).toBe('13\u00a0h\u00a005');
    expect([0, 45, 60, 70, 120, 24 * 60 - 1, 24 * 60, 26 * 60 + 5].map((m) => clair(dureeDite(m * 60_000))))
      .toEqual(['0 min', '45 min', '1 h', '1 h 10', '2 h', '23 h 59', '1 j', '1 j 2 h']);
    expect(dureeDite(-5_000)).toBe('0 min'); // une horloge en avance
    expect(heuresDites('reprise à 14:20, sha 12:345')).toBe('reprise à 14\u00a0h\u00a020, sha 12:345');
    expect(typo('a : b ! 36 %')).toBe('a\u00a0: b\u00a0! 36\u00a0%');
  });

  it.each([
    ['#100 (alice) : Ouvrir la page des tarifs — détail', 'Ouvrir la page des tarifs'],
    ['Salle : lire le journal ; puis le ranger', 'Salle : lire le journal'],
    ['Recevoir les mails à 12:30 (heure locale)', 'Recevoir les mails à 12:30'],
    ['Court', 'Court'],
  ])('titre court : %s', (titre, court) => { expect(titreCourt(titre)).toBe(court); });
});
