import { relative } from 'node:path';
import { openArticleLots } from './articles.js';
import { commitPaths } from './git.js';
import { PLAN_ACTIONS, planCommitMessage } from './plan-commit.js';
import { alreadyDirtyState, commitCommand, committedState, dirtyBefore, planWithDerived } from './plan-derived.js';
import type { DeliveredCtx } from './deliver.js';
import type { Plan } from './plan.js';

/**
 * Sauve le plan où `touched` (lots d'article ouverts ou notés) vient d'être posé ; rend false quand le dépôt est tenu (revue L893 r2, M3) : comme
 * `delivered:`, l'ouverture attend que la porte (ou le run qui touche le plan) rende le dépôt, rien n'est écrit et la ligne d'attente est dite.
 */
function saved(ctx: DeliveredCtx, plan: Plan, touched: string[], ids: string[], sha: string): boolean {
  if (touched.length === 0) return true;
  const deferred = ctx.deferArticles?.(ids, sha);
  if (deferred) ctx.out(`article à rafraîchir : ${touched.join(', ')} — ${deferred}`);
  else plan.save();
  return !deferred;
}

/**
 * Le plan où l'article vient d'être ouvert ou noté, commité avec ses fichiers dérivés (L868, après `plan.regenerate`), nommés ; déjà modifié avant
 * (`before`, fichiers du lead nommés) ou commit refusé : la commande qui les commite ensemble. Rend l'état dit entre parenthèses.
 */
function committed(ctx: DeliveredCtx, plan: Plan, o: { planFile: string; before: string[]; lot: string; opened: boolean }): string {
  const files = planWithDerived(ctx.root, plan, [o.planFile], (l) => ctx.err(`deliver : ${l}`));
  const message = planCommitMessage(ctx.planCommit, { lot: o.lot, action: o.opened ? PLAN_ACTIONS.articleOpened : PLAN_ACTIONS.articleNoted });
  if (o.before.length) return alreadyDirtyState(o.before, files, message);
  try {
    return committedState(commitPaths(ctx.root, files, message), files, [o.planFile]);
  } catch (e) {
    return `commit du plan refusé (${(e as Error).message}), plan modifié, à commiter — ${commitCommand(files, message)}`;
  }
}

/**
 * Livraison verte (L144) : les lots livrés dont le titre est public changent ce que les articles externes racontent, on ouvre
 * donc le lot qui les rafraîchit. Le plan est commité (L388 pendant une vague, L420 aussi hors vague : le livreur lancé à la main le laissait modifié) avec les fichiers que produit `plan.onWrite`, avec
 * le gabarit `plan.commit` (sans la vague hors vague), pour ne pas laisser le plan modifié dans l'arbre — sauf si le plan ou ces fichiers l'étaient
 * déjà avant l'écriture (le lead y a des modifications que ce commit emporterait). Une erreur ici ne défait pas une livraison déjà faite.
 * Dépôt tenu (revue L893 r2, M3) : ni plan écrit ni commit, l'ouverture va dans le plan en attente (`ctx.deferArticles`).
 */
export function refreshArticles(ctx: DeliveredCtx, ids: string[], sha: string): void {
  if (!ctx.plan || !ctx.articles?.length || !ids.length) return;
  try {
    // Relu : le script du projet a pu fermer des lots ou commiter le plan depuis le départ de la livraison, save() ne doit pas l'écraser.
    const plan = ctx.plan.reloaded();
    const planFile = relative(ctx.root, plan.path);
    const before = dirtyBefore(ctx.root, plan, [planFile]); // revue L868 (2) : un fichier du lead sous plan.generated compte aussi
    const wanted = new Set(ids);
    const r = openArticleLots({
      plan,
      root: ctx.root,
      rules: ctx.articles,
      delivered: plan.lots().filter((l) => wanted.has(l.id)),
      publicTitle: ctx.publicTitle ?? ((l) => l.public),
      sha,
      today: ctx.today,
    });
    const touched = [...r.opened, ...r.noted];
    if (!saved(ctx, plan, touched, ids, sha)) return;
    for (const w of r.warnings) ctx.err(`deliver : ${w}`);
    const state = touched.length ? committed(ctx, plan, { planFile, before, lot: touched.join(', '), opened: r.opened.length > 0 }) : '';
    for (const id of r.opened) ctx.out(`article à rafraîchir : ${id} « ${plan.lot(id).title} » ouvert (${state}) — à jouer avec cadence run`);
    for (const id of r.noted) ctx.out(`article à rafraîchir : ${id} déjà ouvert, titres livrés ajoutés en note (${state})`);
    for (const m of r.manual) ctx.out(`article à rafraîchir : ${m}`);
  } catch (e) {
    ctx.err(`deliver : article à rafraîchir non ouvert — ${(e as Error).message}`);
  }
}
