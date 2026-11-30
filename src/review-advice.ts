// Revue conseillée dans le tour du lead (L976, D-52) : pour chaque lot en cours dont des commits attendent la revue de code (aucun verdict, ou des
// commits après le commit relu), le modèle conseillé et sa raison, du même calcul que la fin de `cadence run` (scripts/revue-conseillee.mjs).
import { unreviewedCommits } from './audit.js';
import type { Plan } from './plan.js';
import { ligneRevue, revueConseillee, type RevueConseillee } from '../scripts/revue-conseillee.mjs';

export interface ReviewAdvice { lot: string; commits: number; advice: RevueConseillee }

/** Le champ `reviewAdvice` d'une ligne du tour pour les lots `doing` ; absent quand aucun n'attend de revue. Une clé `review:` mal formée ne casse pas le tour. */
export function reviewAdviceField(plan: Plan, root: string, doing: string[]): { reviewAdvice?: ReviewAdvice[] } {
  const out: ReviewAdvice[] = [];
  for (const lot of doing) {
    const commits = unreviewedCommits(plan, root, lot).map((c) => c.sha);
    if (!commits.length) continue;
    let advice: RevueConseillee | null = null;
    try { advice = revueConseillee(root, { lot, commits }); } catch { /* review: mal formée : raf check la refuse, le tour continue */ }
    if (advice) out.push({ lot, commits: commits.length, advice });
  }
  return out.length ? { reviewAdvice: out } : {};
}

/** Une ligne par lot en attente de revue : « revue en attente · cadence:L976 (3 commits) · revue conseillée : sonnet — 42 lignes, pas d'écran ». */
export function tourReviewLines(rows: { project: string; reviewAdvice?: ReviewAdvice[] }[]): string[] {
  return rows.flatMap((r) => (r.reviewAdvice ?? []).map((a) => `revue en attente · ${r.project}:${a.lot} (${a.commits} commit${a.commits > 1 ? 's' : ''}) · ${ligneRevue(a.advice)}`));
}
