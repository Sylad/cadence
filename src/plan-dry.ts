// Revue L893 r1 (M2) : une écriture de raf jouée à blanc avant sa mise en attente (src/cli/attente-commands.ts).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Plan } from './plan.js';

let plans: Map<string, Plan> | null = null;

/**
 * Pendant `f`, chaque plan n'est lu qu'une fois (les commandes successives travaillent sur le même objet, comme si les précédentes avaient
 * été sauvées) et rien n'est écrit ni commité, quel que soit le chemin (revue L893 r2, B1) : `Plan.save()`, `setDocsOk` d'un plan en lecture
 * seule et les commits de programme (`commitPaths`, `commitAsProgram`) lisent `playingDry()` et ne font rien.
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

/** Un jeu à blanc est-il en cours ? La garde de toute écriture et de tout commit du plan (revue L893 r2, B1). */
export const playingDry = (): boolean => plans !== null;

/** Écrit `file` (son dossier créé au besoin), sauf pendant un jeu à blanc : l'acquittement docs-ok d'un plan en lecture seule, validé sans être écrit. */
export function writeUnlessDry(file: string, text: string): void {
  if (plans) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * Le plan de `path` : lu par `load` hors d'un jeu à blanc, gardé en mémoire pendant (`Plan.reloaded()` compris : relire le disque
 * perdrait ce que les écritures déjà jouées ont posé). Jamais sauvé : la garde est dans `Plan.save()`, pas ici.
 */
export function dryLoaded(path: string, load: () => Plan): Plan {
  if (!plans) return load();
  let plan = plans.get(path);
  if (!plan) {
    plan = load();
    plans.set(path, plan);
  }
  return plan;
}
