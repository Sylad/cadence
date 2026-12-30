import { nextUp } from './audit.js';
import type { Day } from '../dates.js';
import type { Lot, Plan } from './plan.js';

/** Estimation (jours) au plus de laquelle un lot prêt est un gain rapide sans drapeau `quickwin:`. */
const QUICKWIN_MAX = 0.25;

interface Quickwins {
  /** Les lots prêts dont l'estimation tient dans QUICKWIN_MAX, ou qui portent `quickwin:`. */
  quick: Lot[];
  /** Les lots prêts dont le plan ne donne aucune estimation : ni gains rapides ni gros, à estimer. */
  unestimated: Lot[];
}

/**
 * Les gains rapides du plan, pour la section « Gains rapides » de `cadence session start` : les lots prêts (`nextUp` : à faire, `after` clos,
 * condition de tirage tenue, ni récurrents en sommeil ni en cours) dont l'estimation tient dans QUICKWIN_MAX ou qui portent `quickwin:`, et à part les prêts
 * sans estimation. `today` : le jour du tirage (RAF_TODAY), qui juge les `apres:` datés.
 */
export function quickwins(plan: Plan, today?: Day): Quickwins {
  const { ready } = nextUp(plan.lots(), today);
  return {
    quick: ready.filter((l) => l.quickwin || (!l.unestimated && l.estimate <= QUICKWIN_MAX)),
    unestimated: ready.filter((l) => l.unestimated && !l.quickwin),
  };
}

const line = (l: Lot): string => `${l.quickwin ? '⚡ ' : ''}${l.id}  ${l.title}${l.unestimated ? '' : `  (${l.estimate} j)`}`;

/** Les lignes de la section : les gains rapides, puis « Non estimés » et les prêts sans estimation ; vide quand il n'y a ni l'un ni l'autre. */
export function quickwinLines(r: Quickwins): string[] {
  return [...r.quick.map(line), ...(r.unestimated.length ? ['Non estimés', ...r.unestimated.map(line)] : [])];
}
