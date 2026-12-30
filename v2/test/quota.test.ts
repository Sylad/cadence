import { describe, expect, it } from 'vitest';
import { reconnaitreQuota } from '../src/run/quota.js';

// D-15 : en claude -p, la ligne du CLI dit la fin de quota (le champ fixe du flux : run-limite-usage-l1275.test.ts). Heure de référence : mercredi 11-11-2026 17:00 à Paris (16:00 UTC).
const MAINTENANT = new Date('2026-11-11T16:00:00Z');

describe('reconnaitreQuota', () => {
  it('limite hebdo avec jour, heure et fuseau : reprise au prochain jour dit, dans ce fuseau', () => {
    expect(reconnaitreQuota("You've hit your weekly limit · resets Thu 9am (Europe/Paris)", MAINTENANT))
      .toEqual({ limite: 'hebdo', reprise: '2026-11-12T08:00:00.000Z', texte: "You've hit your weekly limit · resets Thu 9am (Europe/Paris)" });
  });

  it('limite hebdo, même jour de la semaine mais heure passée : la semaine suivante', () => {
    expect(reconnaitreQuota("You've hit your weekly limit · resets Wed 9am (Europe/Paris)", MAINTENANT)?.reprise).toBe('2026-11-18T08:00:00.000Z');
  });

  it('limite hebdo avec mois et jour, minutes et fuseau UTC', () => {
    expect(reconnaitreQuota("You’ve hit your weekly limit · resets Nov 14, 5:30pm (UTC)", MAINTENANT)?.reprise).toBe('2026-11-14T17:30:00.000Z');
  });

  it('limite hebdo avec seulement une heure : aujourd hui si elle est à venir, sinon demain', () => {
    expect(reconnaitreQuota("You've hit your weekly limit · resets 8pm (Europe/Paris)", MAINTENANT)?.reprise).toBe('2026-11-11T19:00:00.000Z');
    expect(reconnaitreQuota("You've hit your weekly limit · resets 9am (Europe/Paris)", MAINTENANT)?.reprise).toBe('2026-11-12T08:00:00.000Z');
  });

  it('heure sur 24 h et jour en toutes lettres', () => {
    expect(reconnaitreQuota("You've hit your weekly limit · resets Saturday 21:00 (Europe/Paris)", MAINTENANT)?.reprise).toBe('2026-11-14T20:00:00.000Z');
  });

  it('limite Opus, avec ou sans heure de reprise', () => {
    expect(reconnaitreQuota("You've hit your Opus limit · resets Fri 10am (Europe/Paris)", MAINTENANT)).toMatchObject({ limite: 'opus', reprise: '2026-11-13T09:00:00.000Z' });
    expect(reconnaitreQuota("You've hit your Opus limit", MAINTENANT)).toMatchObject({ limite: 'opus', reprise: null });
  });

  it('revue L700 r1 (D-18) : le jour de la semaine n est jamais lu dans le nom du fuseau', () => {
    // Montevideo, Monaco contiennent « mon », Thunder_Bay « thu » : la reprise est la prochaine 9 h, jeudi 12-11, pas lundi ni la semaine suivante
    expect(reconnaitreQuota("You've hit your weekly limit · resets 9am (America/Montevideo)", MAINTENANT)?.reprise).toBe('2026-11-12T12:00:00.000Z');
    expect(reconnaitreQuota("You've hit your weekly limit · resets 9am (Europe/Monaco)", MAINTENANT)?.reprise).toBe('2026-11-12T08:00:00.000Z');
    expect(reconnaitreQuota("You've hit your weekly limit · resets 8pm (America/Thunder_Bay)", MAINTENANT)?.reprise).toBe('2026-11-12T01:00:00.000Z');
    // un jour dit hors de la parenthèse reste lu
    expect(reconnaitreQuota("You've hit your weekly limit · resets Fri 9am (America/Montevideo)", MAINTENANT)?.reprise).toBe('2026-11-13T12:00:00.000Z');
  });

  it('L864 (issue #75) : la limite de 5 h, texte réel du 25-11 et variantes d heure (12 h, 24 h, avec ou sans fuseau)', () => {
    // texte réel de l'issue #75 : « resets 1:30pm (Europe/Paris) » ; sans fuseau, l'heure se lit dans celui de la machine (lu ici à 10:00 machine)
    const reel = "You've hit your 5-hour limit · resets 1:30pm", matin = new Date(2026, 10, 11, 10, 0);
    const q = reconnaitreQuota(reel, matin)!;
    expect(q).toMatchObject({ limite: '5h', texte: reel });
    const r = new Date(q.reprise!);
    expect([r.getDate(), r.getHours(), r.getMinutes()]).toEqual([11, 13, 30]);
    expect(reconnaitreQuota("You've hit your 5-hour limit · resets 1:30pm (Europe/Paris)", new Date('2026-11-11T09:00:00Z'))?.reprise).toBe('2026-11-11T12:30:00.000Z');
    // avec fuseau, sur 12 h et sur 24 h (lu à 17:00 Paris)
    expect(reconnaitreQuota("You've hit your 5-hour limit · resets 6:30pm (Europe/Paris)", MAINTENANT)?.reprise).toBe('2026-11-11T17:30:00.000Z');
    expect(reconnaitreQuota("You've hit your 5-hour limit · resets 18:30 (Europe/Paris)", MAINTENANT)?.reprise).toBe('2026-11-11T17:30:00.000Z');
    // passage de minuit : « 1:30am » lu à 23:00 Paris, le lendemain dans 2,5 h
    expect(reconnaitreQuota("You've hit your 5-hour limit · resets 1:30am (Europe/Paris)", new Date('2026-11-11T22:00:00Z'))?.reprise).toBe('2026-11-12T00:30:00.000Z');
    // texte réel suivi d'une fin de ligne ou d'espaces (sortie de claude -p)
    expect(reconnaitreQuota(`  ${reel}\n`, MAINTENANT)).toMatchObject({ limite: '5h' });
  });

  it('revue L864 (M1) : une remise à zéro de 5 h passée de peu se lit comme maintenant, jamais le lendemain', () => {
    // horloge de la machine en avance : « resets 1:30pm (Europe/Paris) » lu à 13:30:20 Paris, puis à 13:31 et à 13:44
    for (const lu of ['2026-11-11T12:30:20Z', '2026-11-11T12:31:00Z', '2026-11-11T12:44:00Z'])
      expect(reconnaitreQuota("You've hit your 5-hour limit · resets 1:30pm (Europe/Paris)", new Date(lu))).toMatchObject({ limite: '5h', reprise: new Date(lu).toISOString() });
    // la même chose de l'autre côté de minuit : « 11:50pm » lu à 00:05 Paris le lendemain
    expect(reconnaitreQuota("You've hit your 5-hour limit · resets 11:50pm (Europe/Paris)", new Date('2026-11-11T23:05:00Z'))?.reprise).toBe('2026-11-11T23:05:00.000Z');
  });

  it('revue L864 (M1) : une remise à zéro de 5 h lue à plus de 5 h est rejetée, avec sa raison', () => {
    // 13:30 lu à 17:00 Paris : l'ancien calcul attendait 20,5 h (le lendemain 13:30) ; 1:30pm UTC lu à 16:00 UTC : 21,5 h ; 10pm lu à 17:00 : 5 h passées
    for (const texte of ["You’ve hit your 5-hour limit · resets 13:30 (Europe/Paris)", "You've hit your 5-hour limit · resets 1:30pm (UTC)", "You've hit your 5-hour limit · resets 10:30pm (Europe/Paris)"]) {
      const q = reconnaitreQuota(texte, MAINTENANT)!;
      expect(q).toMatchObject({ limite: '5h', reprise: null });
      expect(q.raison).toMatch(/au-delà des 5 h d'une limite de 5 h : lecture rejetée/);
    }
    expect(reconnaitreQuota("You’ve hit your 5-hour limit · resets 13:30 (Europe/Paris)", MAINTENANT)?.raison).toMatch(/^remise à zéro lue dans 20,5 h/);
    // la limite hebdo garde son comportement : une heure passée renvoie au lendemain
    expect(reconnaitreQuota("You've hit your weekly limit · resets 13:30 (Europe/Paris)", MAINTENANT)).toMatchObject({ reprise: '2026-11-12T12:30:00.000Z' });
    expect(reconnaitreQuota("You've hit your weekly limit · resets 13:30 (Europe/Paris)", MAINTENANT)?.raison).toBeUndefined();
  });

  it('L952 : « Mon 9am » lu à 9:05 (remise à zéro passée de peu) se lit comme maintenant, jamais la semaine suivante (167,9 h)', () => {
    // heure courante injectée : lundi 30-11-2026 9:05 à Paris (08:05 UTC) ; même borne que la limite de 5 h (L864)
    const lu = new Date('2026-11-30T08:05:00Z');
    expect(reconnaitreQuota("You've hit your weekly limit · resets Mon 9am (Europe/Paris)", lu)).toMatchObject({ limite: 'hebdo', reprise: lu.toISOString() });
    expect(reconnaitreQuota("You've hit your weekly limit · resets 9am (Europe/Paris)", lu)?.reprise).toBe(lu.toISOString());
    expect(reconnaitreQuota("You’ve hit your weekly limit · resets Nov 30, 9am (Europe/Paris)", lu)?.reprise).toBe(lu.toISOString());
    // la limite Opus (elle aussi hebdomadaire) suit la même borne
    expect(reconnaitreQuota("You've hit your Opus limit · resets Mon 9am (Europe/Paris)", lu)?.reprise).toBe(lu.toISOString());
    // l'heure dite encore à venir (8:59 lu) reste celle du jour même
    expect(reconnaitreQuota("You've hit your weekly limit · resets Mon 9am (Europe/Paris)", new Date('2026-11-30T07:59:00Z'))?.reprise).toBe('2026-11-30T08:00:00.000Z');
  });

  it('L952 : une remise à zéro hebdo lue à plus de 7 j est rejetée, avec sa raison', () => {
    // « Nov 14 » lu le 15-11 : l'ancien calcul attendait l'an suivant (8 759 h)
    const q = reconnaitreQuota("You’ve hit your weekly limit · resets Nov 14, 5:30pm (UTC)", new Date('2026-11-15T10:00:00Z'))!;
    expect(q).toMatchObject({ limite: 'hebdo', reprise: null });
    expect(q.raison).toMatch(/^remise à zéro lue dans \d+,\d h, au-delà des 7 j d'une limite hebdo : lecture rejetée$/);
  });

  it('heure de reprise illisible : quota reconnu, reprise inconnue', () => {
    expect(reconnaitreQuota("You've hit your weekly limit · resets soon", MAINTENANT)).toMatchObject({ limite: 'hebdo', reprise: null });
  });

  it('un résultat ordinaire, ou qui cite le message au milieu d un compte rendu, n est pas un quota', () => {
    expect(reconnaitreQuota('fini', MAINTENANT)).toBeNull();
    expect(reconnaitreQuota('', MAINTENANT)).toBeNull();
    expect(reconnaitreQuota("J'ai ajouté la reconnaissance de « You've hit your weekly limit · resets Thu 9am » au module.\nfini", MAINTENANT)).toBeNull();
    expect(reconnaitreQuota("Corrigé : « You've hit your 5-hour limit · resets 1:30pm » est un quota.\nfini", MAINTENANT)).toBeNull();
  });
});
