// L812 : la porte d'un cadence run pose CADENCE_TEST_WORKERS selon la charge de la machine et le dit en une ligne.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jouerCommandes } from '../src/run/rejeu.js';
import { io } from './run-outils.js';
import { dossierTemp } from './temp.js';

describe('L812 — CADENCE_TEST_WORKERS de la porte d\'un cadence run', () => {
  it('chaque commande reçoit le nombre choisi ; la ligne de la porte le dit avant les commandes, avec sa raison', () => {
    const worktree = dossierTemp('l812-'), { l, out } = io();
    const r = jouerCommandes(['echo "$CADENCE_TEST_WORKERS" > a', 'echo "$CADENCE_TEST_WORKERS" > b'], { worktree }, out, 10_000, { workers: { workers: 3, part: 12, raison: 'charge 70 sur 32 cœurs' } });
    expect(r.p.ok).toBe(true);
    expect(readFileSync(join(worktree, 'a'), 'utf8').trim()).toBe('3');
    expect(readFileSync(join(worktree, 'b'), 'utf8').trim()).toBe('3');
    expect(l).toEqual(['porte du run : CADENCE_TEST_WORKERS=3 — charge 70 sur 32 cœurs ; délai de chaque commande 0,7 min (L812)']); // 10 s × 12 ÷ 3 (L812/t1)
  });

  it('sans réglage passé : la charge et les cœurs de la machine, ou la valeur de l\'environnement du run', () => {
    const worktree = dossierTemp('l812-'), { l, out } = io();
    jouerCommandes(['echo "$CADENCE_TEST_WORKERS" > a'], { worktree }, out, 10_000);
    expect(l[0]).toMatch(/^porte du run : CADENCE_TEST_WORKERS=\d+ — /);
    expect(l[0]).toContain(`CADENCE_TEST_WORKERS=${readFileSync(join(worktree, 'a'), 'utf8').trim()} `);
  });

  it('L812/t1 : le délai d\'une commande suit les workers réduits — 1 s à la part pleine, 4 s au quart : une commande de 2 s passe', () => {
    const worktree = dossierTemp('l812-'), { out } = io();
    expect(jouerCommandes(['sleep 2'], { worktree }, out, 1000, { workers: { workers: 4, part: 16, raison: 'plancher' } }).p.ok).toBe(true);
    expect(jouerCommandes(['sleep 2'], { worktree }, out, 1000, { workers: { workers: 16, part: 16, raison: 'part pleine' } }).p.ok).toBe(false);
  });

  it('sans commande (--sans-porte) : aucune ligne', () => {
    const { l, out } = io();
    jouerCommandes([], { worktree: dossierTemp('l812-') }, out, 10_000);
    expect(l).toEqual([]);
  });
});
