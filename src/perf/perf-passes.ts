// L1133 : les passes de revue de chaque lot visible terminé, lues dans les verdicts du plan (`review` et `prior_reviews`, L1140) ; cible : 2 au plus.

import type { Lot } from '../plan/plan-types.js';
import { conforme, nonConforme } from '../../scripts/revue-cle.mjs';
import { median } from './percentile.js';

const CIBLE_PASSES = 2;

/** Les lots visibles terminés d'une fenêtre qui portent une revue : la médiane de leurs passes (null sans eux) et ceux qui dépassent la cible. */
export interface PassesVisibles {
  lots: number;
  mediane: number | null;
  cible: number;
  auDela: { project: string; lot: string; passes: number }[];
}

type LotRevu = Pick<Lot, 'id'> & Partial<Pick<Lot, 'visible' | 'review' | 'priorReviews'>>;

/** Les passes d'un lot : ses revues tranchées ; une revue indécise n'a pas relu le lot. */
const passesDe = (l: LotRevu): number =>
  [...(l.priorReviews ?? []), ...(l.review ? [l.review] : [])].filter((v) => conforme(v.verdict) || nonConforme(v.verdict)).length;

/** Les passes des lots des plans (projet → lots) que `dedans` retient : ceux de la fenêtre. */
export function passesVisibles<L extends LotRevu>(plans: Map<string, L[]>, dedans: (l: L) => boolean): PassesVisibles {
  const visibles = [...plans].flatMap(([project, lots]) => lots.filter((l) => l.visible && dedans(l)).map((lot) => ({ project, lot: lot.id, passes: passesDe(lot) })));
  const revus = visibles.filter((x) => x.passes > 0);
  const auDela = revus.filter((x) => x.passes > CIBLE_PASSES).sort((a, b) => b.passes - a.passes || a.project.localeCompare(b.project) || a.lot.localeCompare(b.lot));
  return { lots: revus.length, mediane: median(revus.map((x) => x.passes)), cible: CIBLE_PASSES, auDela };
}

/** Les lignes du rapport lisible : rien quand aucune des deux fenêtres n'a de lot visible relu. */
export function passesLines(cur: PassesVisibles, previous: PassesVisibles): string[] {
  if (cur.lots + previous.lots === 0) return [];
  const dit = (m: number | null): string => (m === null ? 'n/d' : String(m).replace('.', ','));
  const warn = cur.mediane !== null && cur.mediane > cur.cible ? '⚠' : ' ';
  return ['', 'Revues : passes par lot visible',
    `${warn} passes de revue par lot visible : médiane ${dit(cur.mediane)} sur ${cur.lots} lot(s) (précédente ${dit(previous.mediane)} ; cible ${cur.cible} au plus)`,
    ...cur.auDela.map((x) => `  au-delà de la cible : ${x.project}:${x.lot}, ${x.passes} passes`)];
}
