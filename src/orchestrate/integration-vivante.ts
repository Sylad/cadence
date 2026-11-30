import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { planLoader } from '../config.js';
import { cadenceHome, liveWaves } from './registry.js';
import { leadReviewedHandBack } from './cycle/plan-writes.js';
import { type LotState, type RunStore } from './state.js';
import { lotTreeDir } from './worktree.js';

type LeadReview = { head: string; verdict: string };

/**
 * Un lot rendu que `--integrate` peut reprendre (L279, L370) : rendu à l'étape d'intégration (`next: integrate`), ou rendu ailleurs puis corrigé et revu conforme par le lead dans son worktree (la revue porte le dernier commit).
 * Rend le verdict du lead dans ce second cas (`lead`), `{ lead: null }` dans le premier, null si le lot n'est pas reprenable.
 */
export function integrationHandBack(store: RunStore, l: LotState): { lead: LeadReview | null } | null {
  if (l.status !== 'handed-back') return null;
  if (l.next === 'integrate') return { lead: null };
  // La revue du lead est écrite par `raf review` lancé dans le worktree : c'est le plan du worktree qui la porte, pas celui du dépôt principal.
  const tree = lotTreeDir(store.dir, l.project, l.lot, l.repo);
  const lead = existsSync(join(tree, '.git')) ? leadReviewedHandBack(l, planLoader(tree)(), tree) : null;
  return lead ? { lead } : null;
}

/** La revue du lead tient lieu de revue du lot : le rebase reporte son verdict (même patch-id) ou joue la revue courte du diff rebasé. */
export function adoptLeadReview(l: LotState, lead: LeadReview): void {
  l.next = 'integrate';
  l.code = { conforme: true, bloquants: 0, majeurs: 0, mineurs: 0, verdict: lead.verdict, sousTaches: [], nonVerifie: [], head: lead.head };
  l.verdict = lead.verdict;
  l.constats = [];
}

/** La ligne de journal d'une intégration reprise (à la reprise comme sur la vague vivante). */
export const integrationText = (lead: { head: string } | null): string => (lead ? `intégration reprise (--resume --integrate) : revue conforme du lead hors vague, ${lead.head.slice(0, 7)}` : 'intégration reprise (--resume --integrate)');

/** `--resume --integrate` seul (sans --replay, --answer, --budget, --drop ni --continue) sur une vague qui tourne encore : l'intégration est déposée, pas refusée. */
export function depositsOnly(a: { integrate: { replay?: boolean }[]; answers: unknown[]; lotBudgets: unknown[]; drop: unknown[]; budget?: number; continue: boolean }, live: boolean): boolean {
  return live && a.integrate.length > 0 && a.integrate.every((t) => !t.replay) && !a.answers.length && !a.lotBudgets.length && !a.drop.length && a.budget === undefined && !a.continue;
}

/** La vague tourne dans un autre processus de ce dossier, et joue (« running ») : une reprise qui attend le dépôt (L443) est inscrite vivante sans rien jouer encore, elle ne lit pas la file. */
export function runsElsewhere(store: RunStore, launch: string): boolean {
  return store.readWave()?.status === 'running' && liveWaves(cadenceHome()).some((w) => w.wave === store.id && w.cwd === launch && w.pid !== process.pid);
}
