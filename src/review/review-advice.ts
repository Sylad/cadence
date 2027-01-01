// Revue conseillée : pour un lot dont des commits attendent la revue de code (aucun verdict, ou des commits après le commit relu), le modèle
// conseillé et sa raison (scripts/revue-conseillee.mjs). UNE fonction, `lotReviewAdvice`, mesure les commits non revus du lot (unreviewedCommits,
// ceux que compte la porte de `raf done`) ; `cadence lead tour` la lit pour chaque lot en cours, la fin de `cadence run` par `raf commits <lot> --revue`
// (v2/src/run/run.ts). Si le run mesurait ses propres commits et le tour ceux du lot depuis la dernière revue, un lot aurait deux conseils différents.
import { relative } from 'node:path';
import { configRel, unreviewedCommits, unreviewedOfLots } from '../plan/audit.js';
import { planSideAt } from '../plan/plan-side.js';
import type { Plan } from '../plan/plan.js';
import { ligneRevue, revueConseillee, type RevueConseillee } from '../../scripts/revue-conseillee.mjs';

export interface ReviewAdvice { lot: string; commits: number; advice: RevueConseillee }

/**
 * Le conseil pour le lot `lotId` : ses commits non revus (du plus récent au plus ancien), mesurés en un seul diff net ; un lot visible ou avec un écran part
 * sur Opus ; les fichiers du plan (`planSideAt` au dernier de ces commits : le plan, `.cadence/`, `plan.onWrite.files`, `plan.generated`) ne comptent pas.
 * `nonRevus` : ces commits, quand l'appelant les a lus pour tous ses lots (L1337).
 * null : aucun commit n'attend, git illisible, ou une clé `review:` mal formée (raf check la refuse ; le tour et le run continuent sans conseil).
 */
export function lotReviewAdvice(plan: Plan, root: string, lotId: string, nonRevus = unreviewedCommits(plan, root, lotId)): ReviewAdvice | null {
  const commits = nonRevus.map((c) => c.sha);
  if (!commits.length) return null;
  const lot = plan.lots().find((l) => l.id === lotId);
  const side = planSideAt(root, commits[0]!, { planFile: relative(root, plan.path), config: configRel(plan, root) });
  try {
    const advice = revueConseillee(root, { commits, visible: !!(lot?.visible || lot?.screen), plan: side });
    return advice ? { lot: lotId, commits: commits.length, advice } : null;
  } catch {
    return null;
  }
}

/** Le champ `reviewAdvice` d'une ligne du tour pour les lots `doing` ; absent quand aucun n'attend de revue. */
export function reviewAdviceField(plan: Plan, root: string, doing: string[]): { reviewAdvice?: ReviewAdvice[] } {
  const nonRevus = unreviewedOfLots(plan, root, doing);
  const out = doing.flatMap((lot) => lotReviewAdvice(plan, root, lot, nonRevus.get(lot) ?? []) ?? []);
  return out.length ? { reviewAdvice: out } : {};
}

const nCommits = (n: number) => `${n} commit${n > 1 ? 's' : ''}`;

/** Ce qu'imprime `raf commits <lot> --revue`, lu par la fin de `cadence run` : « revue conseillée : sonnet — 42 lignes, pas d'écran (3 commits non revus) ». */
export const reviewAdviceLine = (a: ReviewAdvice) => `${ligneRevue(a.advice)} (${nCommits(a.commits)} non revu${a.commits > 1 ? 's' : ''})`;

/** Une ligne par lot en attente de revue : « revue en attente · cadence:L976 (3 commits) · revue conseillée : sonnet — 42 lignes, pas d'écran ». */
export function tourReviewLines(rows: { project: string; reviewAdvice?: ReviewAdvice[] }[]): string[] {
  return rows.flatMap((r) => (r.reviewAdvice ?? []).map((a) => `revue en attente · ${r.project}:${a.lot} (${nCommits(a.commits)}) · ${ligneRevue(a.advice)}`));
}
