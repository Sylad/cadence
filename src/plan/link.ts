import { subjectRefs } from '../../scripts/refs-du-sujet.mjs'; // L1346 : la règle du sujet, partagée avec la fin d'une fournée
import type { Commit } from '../git.js';
import type { Lot, Ref } from './plan.js';

export { scopeOf, subjectRefs } from '../../scripts/refs-du-sujet.mjs';

export interface Linked {
  /** Commits per lot id, newest first (same order as the log). */
  byLot: Map<string, Commit[]>;
  /** Commits citing no lot at all. */
  orphans: Commit[];
  /** References to ids that are not in the plan. */
  unknown: { commit: Commit; ref: string }[];
}

function isMerge(c: Commit): boolean {
  return /^Merge\b/.test(c.subject);
}

/**
 * Références qui décident à quels lots appartient un commit : celles de son sujet (`subjectRefs`). Le corps n'en désigne aucun : un identifiant
 * cité dans le corps, dans un commit `registre:` ou ailleurs qu'en tête de la description d'un `plan:`, est un renvoi (L909) ; les mentions en
 * passage (« page équipe (L27) ») et les plages (« L28–L31 ») ne comptent pas dès que la portée désigne les lots.
 */
export function citedRefs(c: Commit, refsOf: (text: string) => Ref[]): Ref[] {
  return subjectRefs(c.subject, refsOf).refs;
}

/** `refs` lit les références d'un message : `plan.refs`. */
export function linkCommits(lots: Lot[], commits: Commit[], refsOf: (text: string) => Ref[]): Linked {
  const ids = new Set(lots.map((l) => l.id));
  const tasks = new Set(lots.flatMap((l) => l.tasks.map((t) => `${l.id}/${t.id}`)));
  const byLot = new Map<string, Commit[]>();
  const orphans: Commit[] = [];
  const unknown: Linked['unknown'] = [];
  for (const c of commits) {
    const refs = citedRefs(c, refsOf);
    if (refs.length === 0) {
      if (!isMerge(c)) orphans.push(c);
      continue;
    }
    const seen = new Set<string>();
    for (const r of refs) {
      const full = r.task ? `${r.lot}/${r.task}` : r.lot;
      if (!ids.has(r.lot) || (r.task && !tasks.has(full))) {
        unknown.push({ commit: c, ref: full });
        continue;
      }
      if (seen.has(r.lot)) continue;
      seen.add(r.lot);
      byLot.set(r.lot, [...(byLot.get(r.lot) ?? []), c]);
    }
  }
  return { byLot, orphans, unknown };
}
