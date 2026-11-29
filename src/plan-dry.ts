// Revue L893 r1 (M2) : une écriture de raf jouée à blanc avant sa mise en attente (src/cli/attente-commands.ts).
import type { Plan } from './plan.js';

let plans: Map<string, Plan> | null = null;

/**
 * Pendant `f`, chaque plan n'est lu qu'une fois (les commandes successives travaillent sur le même objet, comme si les précédentes avaient
 * été sauvées) et son `save()` n'écrit rien : ni plan, ni archive, ni `plan.onWrite`.
 */
export function playedDry<T>(f: () => T): T {
  const outer = plans;
  plans = new Map();
  try {
    return f();
  } finally {
    plans = outer;
  }
}

/** Le plan de `path` : lu par `load` hors d'un jeu à blanc, gardé en mémoire et jamais sauvé pendant. */
export function dryLoaded(path: string, load: () => Plan): Plan {
  if (!plans) return load();
  let plan = plans.get(path);
  if (!plan) {
    plan = load();
    // Un plan en lecture seule refuse son save() avant d'écrire ; son docs-ok écrirait directement son propre fichier : pas joué.
    if (plan.readonly) plan.setDocsOk = () => {};
    else plan.save = () => {};
    plans.set(path, plan);
  }
  return plan;
}
