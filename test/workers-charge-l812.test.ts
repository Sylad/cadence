// L812 : la porte locale (cadence run, cadence verify --gate) règle CADENCE_TEST_WORKERS d'après la charge de la machine, et les délais des tests lourds
// suivent la charge. Vécu : le 23-11, run L808 rendu 2 fois porte rouge, Big-Blue (32 cœurs) à 65-79 de charge, tests verts rejoués seuls.
import { describe, expect, it } from 'vitest';
import { delaiSelonWorkers, delaiMaxSelonWorkers, delaiSousCharge, ligneWorkers, partDeLaMachine, workersSelonCharge } from '../scripts/workers-charge.mjs';
import { envRejeu } from '../scripts/rejeu-rouges.mjs';
import { GATE_TIMEOUT_MS } from '../src/porte/remote-gate.js';
import { testWorkers, testWorkersFrom } from '../src/porte/workers.js';
import { BASH_MAX_MS, PORTE_MS } from '../v2/src/socle.js';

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
    expect(w(32, 79, { CADENCE_TEST_WORKERS: '10' })).toEqual({ workers: 10, part: 16, raison: 'posé dans l\'environnement de l\'appelant (réglage de l\'humain, la charge n\'est pas lue)' });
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
    expect(ligneWorkers('porte du run', w(32, 79), 7_200_000)).toMatch(/sessions\) ; délai de chaque commande 120 min \(L812\)$/);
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

// L812/t1 (revue, Majeur 1) : le plancher de workers et le délai d'une commande de la porte (PORTE_MS de cadence run, GATE_TIMEOUT_MS de verify --gate)
// sont réglés ensemble. Le 23-11 (docs/etudes/2026-11-25-temps-lot-prod-et-tests.md), la suite de cadence a pris 1 998 s à 4 workers sous charge 72-76.
describe('L812/t1 — plancher de workers et délai de la porte cohérents', () => {
  const SUITE_AU_PLANCHER_MS = 1_998_000;
  const limites = { PORTE_MS, GATE_TIMEOUT_MS };

  it('les deux limites de 30 min sont la même, pour la part pleine', () => {
    expect(PORTE_MS).toBe(GATE_TIMEOUT_MS);
  });

  for (const [nom, ms] of Object.entries(limites)) {
    it(`${nom} : à chaque charge, délai × workers ≥ ${nom} × part pleine (le temps-worker de la porte ne baisse jamais), quatre fois ${nom} au plus`, () => {
      for (const coeurs of [2, 8, 12, 16, 32, 64]) {
        for (const sessions of ['1', '2', '4']) {
          for (let charge = 0; charge <= 3 * coeurs; charge += 0.5) {
            const x = w(coeurs, charge, { CADENCE_MAX_SESSIONS: sessions });
            const d = delaiSelonWorkers(ms, x);
            expect(d * x.workers).toBeGreaterThanOrEqual(ms * x.part);
            expect(d).toBeGreaterThanOrEqual(ms);
            expect(d).toBeLessThanOrEqual(delaiMaxSelonWorkers(ms));
          }
        }
      }
    });

    it(`${nom} : au plancher (32 cœurs, charge 72-79, 4 workers), le délai couvre la suite mesurée à 1 998 s`, () => {
      for (const charge of [28, 72, 76, 79]) {
        const x = w(32, charge);
        expect(x.workers).toBe(4);
        expect(delaiSelonWorkers(ms, x)).toBeGreaterThan(SUITE_AU_PLANCHER_MS);
      }
      expect(delaiSelonWorkers(ms, w(32, 0))).toBe(ms); // machine libre : rien ne change
    });
  }

  it('la session de run peut attendre une commande de la porte jusqu\'au bout : BASH_MAX_TIMEOUT_MS = le délai d\'une porte au plancher', () => {
    expect(BASH_MAX_MS).toBe(delaiSelonWorkers(PORTE_MS, w(32, 79)));
  });

  it('un réglage de l\'humain sous la part pleine allonge aussi le délai ; au-dessus, le délai reste 30 min', () => {
    expect(delaiSelonWorkers(PORTE_MS, w(32, 0, { CADENCE_TEST_WORKERS: '8' }))).toBe(2 * PORTE_MS);
    expect(delaiSelonWorkers(PORTE_MS, w(32, 0, { CADENCE_TEST_WORKERS: '1' }))).toBe(4 * PORTE_MS);
    expect(delaiSelonWorkers(PORTE_MS, w(32, 0, { CADENCE_TEST_WORKERS: '24' }))).toBe(PORTE_MS);
  });

  it('un seul calcul de la part de la machine : porte déportée (testWorkersFrom) et rejeu seul (envRejeu) rendent celui de workers-charge', () => {
    for (const coeurs of [Number.NaN, 0, 1, 2, 10, 32]) {
      for (const cap of [1, 2, 4]) {
        expect(testWorkers(coeurs, cap)).toBe(partDeLaMachine(coeurs, cap));
        expect(testWorkersFrom({}, coeurs, cap)).toBe(partDeLaMachine(coeurs, cap));
      }
    }
    for (const charge of [0, 20, 79]) {
      for (const env of [{}, { CADENCE_MAX_SESSIONS: '4' }, { CADENCE_TEST_WORKERS: '3' }]) {
        expect(envRejeu(env, 32, charge).CADENCE_TEST_WORKERS).toBe(String(w(32, charge, env).workers));
      }
    }
  });
});
