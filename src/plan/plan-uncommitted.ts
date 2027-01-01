import { relative } from 'node:path';
import { dirtyPaths, git, gitRoot } from '../git.js';
import { PLAN_ACTIONS, planCommitMessage } from './plan-commit.js';
import { commitCommand, dirtyDerived, regeneratedOnSave } from './plan-derived.js';
import type { Plan } from './plan.js';

/** Les chemins produits par une commande (`plan.onWrite.files`, `plan.generated`) que git suit déjà : ce que `plan.regenerate` peut changer. */
function trackedProduced(repo: string, plan: Plan): string[] {
  const paths = [...new Set([...plan.produced, ...(plan.settings.generated ?? [])])];
  if (paths.length === 0) return [];
  const tracked = git(repo, ['-c', 'core.quotepath=off', 'ls-files', '-z', '--', ...paths]).split('\0').filter(Boolean);
  return paths.filter((p) => tracked.some((f) => f === p || f.startsWith(`${p}/`)));
}

/**
 * `raf done`, `raf ux <lot>` et `raf review <lot>` écrivent le plan et ne le commitent jamais (voulu : raf n'a pas de réglage qui commite, docs/raf.md) :
 * la commande de commit du plan et des fichiers que `plan.onWrite` produit, et des fichiers dérivés que git voit modifiés (`plan.files`, `plan.generated`),
 * au gabarit `plan.commit` du projet. Null hors d'un dépôt git ou quand rien n'est à commiter.
 * Avec `plan.regenerate`, raf l'a rejouée après son écriture (L991) : ses dérivés modifiés sont dans la commande. Quand elle n'a pas été rejouée
 * ou a échoué, la commande la joue d'abord et commite aussi les chemins produits suivis (L939) : la Nouveauté ou la copie publiée qu'elle
 * rafraîchit part avec le plan.
 */
function uncommittedPlanCommand(plan: Plan, root: string, lot: string, template: string | undefined, action: string = PLAN_ACTIONS.done): string | null {
  const repo = gitRoot(root);
  if (!repo) return null;
  // Seuls les chemins que git voit modifiés : `git add` d'un chemin absent ou ignoré est fatal.
  const paths = [...new Set([
    ...dirtyPaths(repo, [relative(repo, plan.path), ...plan.archiveFiles().map((f) => relative(repo, f))]), ...dirtyDerived(repo, plan),
  ])];
  if (paths.length === 0) return null;
  const message = planCommitMessage(template, { lot, action });
  const regenerate = plan.settings.regenerate;
  if (!regenerate || regeneratedOnSave() === 'ok') return `plan non commité : raf ne commite jamais (voulu, ce n'est pas un réglage), à commiter :\n  ${commitCommand(paths, message)}`;
  const produced = trackedProduced(repo, plan);
  // Un fichier sous un dossier produit part avec lui : ne pas le nommer deux fois.
  const all = [...new Set([...paths.filter((p) => !produced.some((d) => p.startsWith(`${d}/`))), ...produced])];
  return `plan non commité : raf ne commite jamais (voulu, ce n'est pas un réglage), à régénérer (plan.regenerate) et commiter :\n  `
    + `( ${regenerate} ) && ${commitCommand(all, message)}`;
}

let committedNext = false;
/**
 * `raf attente appliquer` commite chaque écriture jouée aussitôt et le dit (« plan commité <sha> ») : pendant qu'il joue, la commande de commit
 * n'est pas dite, elle précéderait le commit qui la rend caduque (L962). Un commit refusé ou un plan déjà modifié par le lead ont leur propre ligne.
 */
export function planCommittedNext(on: boolean): void {
  committedNext = on;
}

let replayedDry = false;
/** Avant une mise en attente, les écritures déjà en attente sont rejouées à blanc : elles ont été acceptées, seule l'écriture neuve peut être refusée. */
export function pendingReplayed(on: boolean): void {
  replayedDry = on;
}

/** L'écriture jouée a-t-elle été acceptée plus tôt, à la mise en attente (application, ou rejeu à blanc) ? Personne n'est là pour la retaper. */
export const dejaEnAttente = (): boolean => committedNext || replayedDry;

/** Dit sur `out` la commande de commit du plan, quand il y a quelque chose à commiter (rien sinon). */
export function printUncommittedPlan(out: (line: string) => void, ...args: Parameters<typeof uncommittedPlanCommand>): void {
  if (committedNext) return;
  const command = uncommittedPlanCommand(...args);
  if (command) out(command);
}

/**
 * Après les autres écritures de raf (`start`, `todo`, `drop`, `add`, `note`…) : la même commande, seulement quand un fichier dérivé du plan
 * (`plan.onWrite.files` ou ce que `plan.regenerate` vient de régénérer) est modifié — sinon un « git commit -- .cadence/raf.yaml » le laisse
 * derrière et la porte du livreur rougit sur la copie publiée périmée (ol-companion L273, 27-11, L939) — ou quand `plan.regenerate` a échoué :
 * la commande la rejoue avant le commit (L991).
 */
export function printDerivedPlanCommit(out: (line: string) => void, ...args: Parameters<typeof uncommittedPlanCommand>): void {
  const [plan, root] = args;
  const repo = gitRoot(root);
  if (repo && (regeneratedOnSave() === 'failed' || dirtyDerived(repo, plan).length > 0)) printUncommittedPlan(out, ...args);
}
