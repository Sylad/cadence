import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { arretMinutes, arretSlots, arretSuffix, readLeadArret, RUN_MINUTES_DEFAULT } from '../src/lead/arret.js';
import { tempDir } from './helpers.js';

// L904 (D-34) : le 26-11, le lead avait lu 17:23 sans en tenir compte. Avec `lead.arret` (« 19:30/20:00 »), la ligne des créneaux de lead tour et de
// lead release dit l'heure, le temps restant avant chaque échéance, et ⚠ quand un run médian (cadence perf) ne tient plus avant elle.

beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});

/** Une heure locale du 26-11 : la ligne lit l'heure de la machine, comme le lead la lit. */
const at = (h: number, m: number) => new Date(2026, 10, 26, h, m, 0);

function leadDir(arret?: string): string {
  const dir = tempDir();
  writeFileSync(join(dir, 'cadence.yaml'), arret === undefined ? 'priority: []\n' : `priority: []\nlead:\n  arret: ${arret}\n`);
  return dir;
}

async function cad(dir: string, now: Date, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-26' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out, err: err.join('\n') };
}

describe('lead.arret : heure et échéances du soir (L904)', () => {
  it('lit une ou plusieurs heures « hh:mm » ; 00:00 vaut la fin du jour (1440), pas 0 ; refuse le reste en nommant la clé', () => {
    expect(arretMinutes('19:30')).toBe(1170);
    expect(arretMinutes('00:00')).toBe(1440);
    expect(arretMinutes('24:00')).toBe(1440);
    expect(arretMinutes('9:05')).toBe(545);
    for (const bad of ['19h30', '25:00', '19:60', '24:01', '', 'soir']) expect(arretMinutes(bad)).toBeNull();
    expect(readLeadArret(leadDir())).toBeNull();
    expect(readLeadArret(leadDir('"20:00/19:30"'))).toEqual([1170, 1200]);
    expect(readLeadArret(leadDir('19:30/20:00'))).toEqual([1170, 1200]);
    expect(readLeadArret(leadDir('"00:00"'))).toEqual([1440]);
    expect(() => readLeadArret(leadDir('"19h30"'))).toThrow(/lead\.arret doit être/);
    expect(() => readLeadArret(leadDir('1930'))).toThrow(/lead\.arret doit être/);
  });

  it('dit l’heure et le temps restant avant chaque échéance ; ⚠ quand il reste moins qu’un run médian ; « passée » après', () => {
    expect(arretSuffix([1170, 1200], at(17, 23), 30)).toBe(' · il est 17:23 · 19:30 dans 2 h 07 min · 20:00 dans 2 h 37 min');
    expect(arretSuffix([1170, 1200], at(19, 5), 30))
      .toBe(' · il est 19:05 · 19:30 dans 25 min ⚠ trop tard pour un run de ~30 min · 20:00 dans 55 min');
    expect(arretSuffix([1170, 1200], at(19, 45), 42.4))
      .toBe(' · il est 19:45 · 19:30 passée · 20:00 dans 15 min ⚠ trop tard pour un run de ~42 min');
    // exactement la durée d'un run : il tient encore
    expect(arretSuffix([1200], at(19, 30), 30)).toBe(' · il est 19:30 · 20:00 dans 30 min');
    // règle « arrêt à minuit » : à 23:40, minuit est dans 20 min, pas passé depuis 23 h 40
    expect(arretSuffix([1440], at(23, 40), 30)).toBe(' · il est 23:40 · 00:00 dans 20 min ⚠ trop tard pour un run de ~30 min');
    expect(arretSuffix([1440], at(17, 0), 30)).toBe(' · il est 17:00 · 00:00 dans 7 h 00 min');
  });

  it('la médiane vient de cadence perf, 30 min sans médiane ; rien sans la clé ; une valeur refusée donne sa ligne d’erreur', () => {
    const dir = leadDir('19:30/20:00');
    expect(arretSlots(dir, at(19, 10), '2026-11-26', () => 15).suffix).toBe(' · il est 19:10 · 19:30 dans 20 min · 20:00 dans 50 min');
    expect(arretSlots(dir, at(19, 10), '2026-11-26', () => null).suffix).toContain(`19:30 dans 20 min ⚠ trop tard pour un run de ~${RUN_MINUTES_DEFAULT} min`);
    expect(arretSlots(leadDir(), at(19, 10), '2026-11-26', () => 15)).toEqual({ suffix: '', errors: [] });
    expect(arretSlots(leadDir('"tard"'), at(19, 10), '2026-11-26', () => 15)).toEqual({
      suffix: '', errors: ['cadence.yaml · ✗ erreur : lead.arret doit être une ou plusieurs heures « hh:mm » séparées par « / » (ex. « 19:30/20:00 »), pas "tard"'],
    });
  });

  it('lead tour et lead release : la ligne des créneaux porte l’heure et les échéances quand la clé est posée, et seulement alors', async () => {
    const p = tempDir();
    await cad(p, at(17, 23), 'init', '--project', 'alpha', '--no-hook');
    const tour = await cad(p, at(17, 23), 'lead', 'tour');
    // le projet seul, sans clé : la ligne d'avant, intacte
    expect(tour.out.find((l) => l.includes('créneaux libres'))).toMatch(/créneaux libres : \d+ sur \d+$/);
    appendFileSync(join(p, 'cadence.yaml'), '\nlead:\n  arret: 19:30/20:00\n');
    const withKey = await cad(p, at(19, 5), 'lead', 'tour');
    expect(withKey.code).toBe(0);
    expect(withKey.out.find((l) => l.includes('créneaux libres'))).toMatch(
      /créneaux libres : \d+ sur \d+ · il est 19:05 · 19:30 dans 25 min ⚠ trop tard pour un run de ~\d+ min · 20:00 dans 55 min$/);
    const release = await cad(p, at(17, 23), 'lead', 'release', 'revue');
    expect(release.code).toBe(0);
    expect(release.out.find((l) => l.includes('créneaux libres'))).toMatch(/ · il est 17:23 · 19:30 dans 2 h 07 min · 20:00 dans 2 h 37 min$/);
  });
});
