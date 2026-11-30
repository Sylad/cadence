import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cadenceHome, freeSlots, liveWaves, registerWave, unregisterWave } from '../src/orchestrate/registry.js';
import { tempDir } from './helpers.js';

const wave = (over = {}) => ({ pid: process.pid, wave: 'w1', started: 'x', cwd: '/p', repos: ['/p/a'], ...over });

describe('registre des vagues vivantes (L71)', () => {
  it('une vague enregistrée est listée, puis retirée', () => {
    const home = tempDir();
    registerWave(home, wave());
    expect(liveWaves(home)).toEqual([wave({ start: expect.any(String) })]);
    unregisterWave(home, process.pid);
    expect(liveWaves(home)).toEqual([]);
  });

  it("l'entrée d'un pid mort est ignorée (et écartée à l'enregistrement suivant)", () => {
    const home = tempDir();
    mkdirSync(join(home, 'waves'), { recursive: true });
    writeFileSync(join(home, 'waves/999999999.json'), JSON.stringify(wave({ pid: 999999999, wave: 'morte' })));
    expect(liveWaves(home)).toEqual([]);
    registerWave(home, wave());
    expect(existsSync(join(home, 'waves/999999999.json'))).toBe(false);
  });

  it('cadenceHome : CADENCE_HOME, sinon ~/.cadence', () => {
    expect(cadenceHome({ CADENCE_HOME: '/x' })).toBe('/x');
    expect(cadenceHome({ HOME: '/h' })).toMatch(/\.cadence\/orchestrate$/);
  });
});

describe('identité du porteur : pid + heure de démarrage (L71/t3)', () => {

  it("une vague du registre dont le pid est réutilisé n'est plus vivante", () => {
    const home = tempDir();
    registerWave(home, wave({ start: 'pas-la-meme-heure' }));
    expect(liveWaves(home)).toEqual([]);
  });

  /** Attend (au plus 10 s) qu'une condition devienne vraie : seule la durée de l'attente dépend de la charge, pas le résultat. */
  const until = async (cond: () => boolean) => {
    for (let i = 0; i < 1000 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(cond()).toBe(true);
  };
});

describe('registerWave (L71/t4)', () => {
  it("les .tmp d'une inscription en cours ne sont pas touchés au nettoyage", () => {
    const home = tempDir();
    mkdirSync(join(home, 'waves'), { recursive: true });
    writeFileSync(join(home, 'waves/4242.json.tmp'), '{"pid":4242');
    registerWave(home, wave());
    expect(existsSync(join(home, 'waves/4242.json.tmp'))).toBe(true);
  });
});

describe('créneaux libres (L141)', () => {
  const w = (cap: number | undefined, repos: string[]) => wave({ cap, repos });
  it('sans vague : tout le plafond est libre', () => {
    expect(freeSlots([], 2)).toBe(2);
  });
  it('une vague retire min(plafond, dépôts qu\'elle tient)', () => {
    expect(freeSlots([w(2, ['/a'])], 2)).toBe(1);
    expect(freeSlots([w(2, ['/a', '/b', '/c'])], 2)).toBe(0);
    expect(freeSlots([w(1, ['/a', '/b'])], 2)).toBe(1);
  });
  it('deux vagues s\'additionnent, jamais sous zéro ; plafond inconnu : le total', () => {
    expect(freeSlots([w(2, ['/a']), w(2, ['/b'])], 2)).toBe(0);
    expect(freeSlots([w(2, ['/a', '/b']), w(2, ['/c', '/d'])], 2)).toBe(0);
    expect(freeSlots([w(undefined, ['/a', '/b'])], 2)).toBe(0);
  });
  it('plafond commun (L395) : une vague à 4 à côté d\'une vague à 3 ne retient pas plus que 3', () => {
    expect(freeSlots([w(4, ['/a', '/b', '/c', '/d']), w(3, ['/e'])], 6)).toBe(2);
  });
});
