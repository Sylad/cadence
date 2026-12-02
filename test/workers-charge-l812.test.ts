// L812 : la porte locale (cadence run, cadence verify --gate) règle CADENCE_TEST_WORKERS d'après la charge de la machine, et les délais des tests lourds
// suivent la charge. Vécu : le 23-11, run L808 rendu 2 fois porte rouge, Big-Blue (32 cœurs) à 65-79 de charge, tests verts rejoués seuls.
import { describe, expect, it } from 'vitest';
import { delaiSousCharge, ligneWorkers, workersSelonCharge } from '../scripts/workers-charge.mjs';

const w = (coeurs: number, charge: number, env: Record<string, string | undefined> = {}) => workersSelonCharge({ env, coeurs, charge });

describe('L812 — CADENCE_TEST_WORKERS selon la charge', () => {
  it('machine libre : la part pleine, cœurs ÷ plafond de sessions (2 par défaut, L350)', () => {
    expect(w(32, 6).workers).toBe(16);
    expect(w(32, 6).raison).toBe('charge 6 sur 32 cœurs : la part pleine, 32 cœurs ÷ 2 sessions');
    expect(w(32, 0, { CADENCE_MAX_SESSIONS: '4' }).workers).toBe(8);
    expect(w(12, 0.4).workers).toBe(6);
  });

  it('machine occupée : les cœurs que la charge laisse libres, sous la part pleine', () => {
    expect(w(32, 20).workers).toBe(12);
    expect(w(32, 20).raison).toBe('charge 20 sur 32 cœurs : les 12 cœurs libres, sous la part pleine (16 = 32 ÷ 2 sessions)');
    expect(w(32, 25.5).workers).toBe(6); // 6,5 libres, arrondi vers le bas
  });

  it('machine saturée (23-11 : 65 à 79 pour 32 cœurs) : le plancher, un quart de la part pleine, arrondi vers le haut', () => {
    expect(w(32, 79).workers).toBe(4);
    expect(w(32, 79).raison).toBe('charge 79 sur 32 cœurs, 0 cœur(s) libre(s) : le plancher, un quart de la part pleine (16 = 32 ÷ 2 sessions)');
    expect(w(32, 65.24).raison).toContain('charge 65,2 sur 32 cœurs');
    expect(w(12, 30).workers).toBe(2); // part 6, plancher 2
    expect(w(2, 9).workers).toBe(1); // part 1 : jamais moins d'un worker
    expect(w(32, 28).workers).toBe(4); // 4 libres = le plancher
  });

  it('une valeur entière positive posée par l\'humain l\'emporte, la charge n\'est pas lue ; sinon le calcul', () => {
    expect(w(32, 79, { CADENCE_TEST_WORKERS: '10' })).toEqual({ workers: 10, raison: 'posé dans l\'environnement de l\'appelant (réglage de l\'humain, la charge n\'est pas lue)' });
    for (const v of ['0', '-2', '1.5', 'x', '']) expect(w(32, 79, { CADENCE_TEST_WORKERS: v }).workers).toBe(4);
  });

  it('cœurs ou charge illisibles : 1 cœur au moins, charge nulle (la part pleine)', () => {
    expect(w(Number.NaN, 0).workers).toBe(1);
    expect(w(0, 0).workers).toBe(1);
    expect(w(32, Number.NaN).workers).toBe(16);
    expect(w(32, -3).workers).toBe(16);
    expect(w(32, 0, { CADENCE_MAX_SESSIONS: 'abc' }).workers).toBe(16);
  });

  it('la ligne de la porte dit le nombre choisi et pourquoi', () => {
    expect(ligneWorkers('porte du run', w(32, 79))).toBe('porte du run : CADENCE_TEST_WORKERS=4 — charge 79 sur 32 cœurs, 0 cœur(s) libre(s) : le plancher, un quart de la part pleine (16 = 32 ÷ 2 sessions) (L812)');
  });
});

describe('L812 — délais des tests dérivés de la charge', () => {
  it('le délai mesuré machine libre, multiplié par charge ÷ cœurs, entre 1 et 4', () => {
    expect(delaiSousCharge(30_000, 6, 32)).toBe(30_000);
    expect(delaiSousCharge(30_000, 32, 32)).toBe(30_000);
    expect(delaiSousCharge(120_000, 79, 32)).toBe(296_250);
    expect(delaiSousCharge(30_000, 500, 32)).toBe(120_000);
  });
  it('charge ou cœurs illisibles : le délai tel quel', () => {
    expect(delaiSousCharge(30_000, Number.NaN, 32)).toBe(30_000);
    expect(delaiSousCharge(30_000, 50, 0)).toBe(30_000);
  });
  it('sans argument, la charge de la machine : jamais sous le délai donné ni au-dessus de 4 fois', () => {
    const d = delaiSousCharge(1000);
    expect(d).toBeGreaterThanOrEqual(1000);
    expect(d).toBeLessThanOrEqual(4000);
  });
});
