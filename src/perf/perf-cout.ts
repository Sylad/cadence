// Le coût par lot livré de `cadence perf` (R8 à R10), sorti de perf.ts (L1065) : lots livrés d'une fenêtre chiffrés depuis les étapes de leurs journaux.
import { stepEuros } from '../cost/cost.js';
import type { Journal } from '../corrections/corrections.js';
import type { PriceGrid } from './perf-config.js';
import type { Indicator } from './perf.js';
import { costedWithoutGrid } from './perf-runs.js';

export interface CostBlock {
  /** Médiane du coût des lots livrés de la fenêtre, étapes de tous leurs journaux ; `lots` = lots calculés. */
  perDelivered: Indicator;
  /** Modèle sans prix dans la grille (ou « inconnu ») → nombre de lots livrés écartés du coût, les deux fenêtres ensemble. */
  withoutPrice: Record<string, number>;
  /** Lots livrés sans aucun journal, écartés du coût. */
  withoutJournal: { current: number; previous: number };
  /** Monnaie déclarée sous `perf.currency` ; absente, les montants s'impriment sans symbole. */
  currency?: string;
}

/** Ce que coûtent les lots livrés d'une fenêtre : le montant de chaque lot chiffré, les modèles sans prix (lots écartés par modèle), les lots sans journal. */
interface WindowCost {
  euros: number[];
  missing: Map<string, number>;
  withoutJournal: number;
}

/** Le coût des lots livrés `done` d'une fenêtre ; `journalsOf` : les journaux de chaque lot, par clé « projet\0id ». */
export function costOf(done: { project: string; lot: { id: string } }[], journalsOf: Map<string, { j: Journal }[]>, prices: PriceGrid | null): WindowCost {
  const euros: number[] = [];
  const missing = new Map<string, number>();
  let withoutJournal = 0;
  for (const { project, lot } of done) {
    const journals = journalsOf.get(`${project}\0${lot.id}`);
    if (!journals) {
      withoutJournal++;
      continue;
    }
    // Sans grille, seul un lot dont chaque étape porte son montant (les runs) ou ne compte rien se chiffre.
    if (!costedWithoutGrid(prices, journals.flatMap((d) => d.j.steps))) continue;
    let sum = 0;
    const lacking = new Set<string>();
    for (const step of journals.flatMap((d) => d.j.steps)) {
      const e = stepEuros(step, prices ?? {});
      if (typeof e === 'number') sum += e;
      else lacking.add(e.missing);
    }
    for (const m of lacking) missing.set(m, (missing.get(m) ?? 0) + 1);
    if (lacking.size === 0) euros.push(sum);
  }
  return { euros, missing, withoutJournal };
}

/** Modèle sans prix → lots livrés écartés du coût, les deux fenêtres ensemble. */
export function withoutPriceOf(costs: { current: WindowCost; previous: WindowCost }): Record<string, number> {
  const withoutPrice: Record<string, number> = {};
  for (const m of [...costs.current.missing.keys(), ...costs.previous.missing.keys()])
    withoutPrice[m] = (costs.current.missing.get(m) ?? 0) + (costs.previous.missing.get(m) ?? 0);
  return withoutPrice;
}
