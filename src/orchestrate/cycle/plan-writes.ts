import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { lotWork } from '../../audit.js';
import { type Plan } from '../../plan.js';
import { type LotState } from '../state.js';
import { repoBranch } from '../integrate.js';
import { trackedDirty } from '../worktree.js';

/**
 * Pourquoi le dépôt du lead n'est plus celui que l'intégration a vu au départ : branche changée ou HEAD détaché (R24), fichier suivi modifié (R8). Null s'il est intact.
 * `tolerated` écarte les fichiers modifiés que l'intégration accepte (L673) ; sans lui, tout fichier suivi modifié refuse.
 */
export function leadMoved(repo: string, base: string, tolerated: (f: string) => boolean = () => false): string | null {
  const cur = repoBranch(repo);
  if (cur !== base) return `le dépôt est sur ${cur ?? 'HEAD détaché'} et non sur ${base}`;
  const dirty = trackedDirty(repo).filter((f) => !tolerated(f));
  return dirty.length ? `arbre du dépôt modifié (${dirty.join(', ')})` : null;
}

/** Début de la cause d'un lot rendu sur le refus d'écrire les notes d'hypothèses de sa fiche, et des mineurs de la revue de sa fiche (handBackPlan). */
const HYPOTHESES_HANDBACK = 'notes des hypothèses de la fiche : ';
const MINORS_HANDBACK = 'notes des mineurs de la revue de ';

/**
 * Lot rendu sur une écriture de plan refusée hors intégration (R26) : en worktree il garde l'étape atteinte (`next`), et `--resume --replay` le rejoue à cette étape
 * (décision du lead du 24-10). Aucun champ d'état : la cause rendue le désigne.
 */
const planNoteHandBack = (l: LotState): boolean => l.status === 'handed-back' && l.next !== null && l.next !== undefined && !!l.outcome && (l.outcome.startsWith(HYPOTHESES_HANDBACK) || l.outcome.startsWith(MINORS_HANDBACK));

/**
 * Un lot rendu hors de l'étape d'intégration (budget, revue non conforme…) que le lead a fait corriger puis revoir hors vague (L370) : sa revue de code du plan
 * porte le dernier commit de travail du lot dans son worktree, donc rien n'a été commité après elle. Rend le sha relu et le verdict du lead, ou null.
 */
export function leadReviewedHandBack(l: LotState, plan: Plan, treeDir: string): { head: string; verdict: string } | null {
  if (l.status !== 'handed-back' || l.next === 'integrate' || planNoteHandBack(l) || !existsSync(join(treeDir, '.git'))) return null;
  const review = plan.lots().find((x) => x.id === l.lot)?.review;
  const tip = lotWork(plan, treeDir, l.lot)[0]?.sha;
  return review?.commit && tip && review.commit === tip ? { head: tip, verdict: review.verdict } : null;
}
