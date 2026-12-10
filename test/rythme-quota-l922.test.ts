import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fenetreTravail, projection, readLeadRythme, tourRythmeLines, travailEntre } from '../src/lead/rythme.js';
import { tempDir } from './helpers.js';

// L922/t7 (L7) : la garde de rythme du quota hebdo dans lead tour.
const t = (j: number, h: number, m = 0) => new Date(2026, 11, j, h, m).getTime();
const reset = t(12, 9); // samedi 12-12 09:00 ; la semaine part du samedi 05-12 09:00
const journee = { debut: 8 * 60, fin: 20 * 60 };

function dossier(yaml = '', quota?: Record<string, unknown>) {
  const lead = tempDir();
  const home = tempDir();
  if (yaml) writeFileSync(join(lead, 'cadence.yaml'), yaml);
  if (quota) writeFileSync(join(home, 'hud-quota.json'), JSON.stringify(quota));
  return { lead, env: { CADENCE_HOME: home } };
}

describe('L922/t7 — rythme du quota', () => {
  it('compte les heures de travail seulement', () => {
    expect(travailEntre(t(5, 9), t(10, 12), journee)).toBe(63 * 3_600_000);
    expect(travailEntre(t(10, 21), t(11, 7), journee)).toBe(0);
    expect(travailEntre(t(10, 12), t(10, 11), journee)).toBe(0);
  });

  it('projette le quota vide avant la remise à zéro et conseille un plafond ; rien quand il tient', () => {
    const p = projection({ percent: 90, at: t(10, 12), reset }, journee, 5)!;
    expect(new Date(p.vide)).toEqual(new Date(t(10, 19)));
    expect(p.plafond).toBe(1);
    expect(p.heures).toBe(63);
    // à 50 %, le reste tient 63 h de travail : après la remise à zéro
    expect(projection({ percent: 50, at: t(10, 12), reset }, journee, 5)).toBeNull();
    // un rythme juste au-dessus : le plafond conseillé garde la plupart des créneaux
    const juste = projection({ percent: 76, at: t(10, 12), reset }, journee, 5)!;
    expect(juste.plafond).toBe(4); // 24 % pour 21 h contre 76 % en 63 h : 0,95 du rythme, 4 créneaux sur 5
    // moins de 2 h de travail depuis la remise à zéro : le rythme n'est pas lisible
    expect(projection({ percent: 30, at: t(5, 10), reset: t(12, 9) }, journee, 5)).toBeNull();
    // déjà vide : la date est maintenant
    expect(projection({ percent: 100, at: t(10, 12), reset }, journee, 5)!.vide).toBe(t(10, 12));
  });

  it('lead tour : la ligne ⚠ avec la date et le plafond conseillé ; rien sans relevé, relevé périmé, quota qui tient, lead.rythme: off', () => {
    const q = { window: 'seven_day', percent: 90, resetsAt: new Date(reset).toISOString(), at: t(10, 12) };
    const { lead, env } = dossier('', q);
    expect(tourRythmeLines(env, lead, t(10, 12), 5)).toEqual([
      '⚠ rythme du quota : 90 % en 63 h de travail (08:00–20:00) depuis la remise à zéro, le quota serait vide vers jeu. 10-12 19:00, avant la remise à zéro (sam. 12-12 09:00) · plafond conseillé : 1 créneau sur 5 (cadence lead plafond 1)',
    ]);
    expect(tourRythmeLines(dossier('').env, lead, t(10, 12), 5)).toEqual([]);
    expect(tourRythmeLines(dossier('', { ...q, percent: 50 }).env, lead, t(10, 12), 5)).toEqual([]);
    expect(tourRythmeLines(env, lead, t(12, 10), 5)).toEqual([]);
    // L1064 : la fenêtre se lit dans le relevé ; sans elle, ou d'une autre fenêtre, pas de projection sur une semaine
    const { window: _w, ...sansFenetre } = q;
    expect(tourRythmeLines(dossier('', sansFenetre).env, lead, t(10, 12), 5)).toEqual([]);
    expect(tourRythmeLines(dossier('', { ...q, window: 'five_hour' }).env, lead, t(10, 12), 5)).toEqual([]);
    const off = dossier('lead:\n  rythme: off\n', q);
    expect(tourRythmeLines(off.env, off.lead, t(10, 12), 5)).toEqual([]);
    const faux = dossier('lead:\n  rythme: vite\n', q);
    expect(tourRythmeLines(faux.env, faux.lead, t(10, 12), 5)).toEqual(['cadence.yaml · ✗ erreur : lead.rythme doit être « on » ou « off », pas "vite"']);
  });

  it('les heures de travail suivent lead.reprise et la dernière échéance de lead.arret', () => {
    const { lead } = dossier('lead:\n  arret: "19:30/22:00"\n  reprise: "07:00"\n');
    expect(fenetreTravail(lead)).toEqual({ debut: 420, fin: 1320 });
    expect(fenetreTravail(dossier('').lead)).toEqual(journee);
    expect(readLeadRythme(dossier('').lead)).toBe(true);
  });
});
