import type { Commit } from '../git.js';
import type { Lot, Ref } from './plan.js';
import { commitOfPastPass, isRecurring } from './recurring.js';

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

/** Portée d'un sujet « type(L24,L25)! : … » ; null sans parenthèses. */
export function scopeOf(subject: string): string | null {
  return /^[\w-]+\(([^)]*)\)!?\s*:/.exec(subject)?.[1] ?? null;
}

/** Commit d'entretien du plan : hors de sa portée, seuls les lots qui ouvrent sa description sont les siens (L909). */
const PLAN_TYPE = /^plan!?$/i;
/** Commit du registre des demandes : sa description s'ouvre sur une demande (D-6), jamais sur un lot ; hors de sa portée, aucun lot (L909, L926). */
const REGISTER_TYPE = /^registre!?$/i;

/**
 * Les lots que désigne un SUJET (L806, L909, L940) : la portée « type(L24): … » quand elle en cite ; sinon le préfixe d'avant les deux-points
 * (« L113: … », « L1 : … ») quand il en cite ; aucun pour un commit `registre:` (« registre: D-6 — UXW-41 vérifié, reste UXW-45 ») ; pour un
 * commit `plan:`, ceux qui ouvrent sa description (« plan: L3 clos » → L3), aucun cité plus loin (« plan: crée L2 (L1 cité) ») ; sinon tous ceux du sujet (« fix(qualite): … (L1) », L771). `explicit` : la portée ou le préfixe les nomment.
 * Une seule règle pour `raf commits`, l'audit, la porte de revue, la garde de push et la ligne « livré : » de deliver.
 */
export function subjectRefs(subject: string, refsOf: (text: string) => Ref[]): { refs: Ref[]; explicit: boolean } {
  const scope = scopeOf(subject);
  const scoped = scope === null ? [] : refsOf(scope);
  if (scoped.length) return { refs: scoped, explicit: true };
  const colon = subject.indexOf(':');
  if (colon < 0) return { refs: refsOf(subject), explicit: false };
  const head = subject.slice(0, colon).split('(')[0].trim();
  const prefixed = refsOf(subject.slice(0, colon));
  if (prefixed.length) return { refs: prefixed, explicit: true };
  if (REGISTER_TYPE.test(head)) return { refs: [], explicit: false };
  return { refs: PLAN_TYPE.test(head) ? leadingRefs(subject.slice(colon + 1), refsOf) : refsOf(subject), explicit: false };
}

/** Les mots qui lient deux identifiants de tête (« L743 et L758 ») ; « à » ou un tiret disent une plage, qui ne compte pas. */
const AND_WORDS = new Set(['et', 'and', '&']);

/**
 * Les lots qui ouvrent un texte (« L3 clos », « L1, L2 : … », « L743 et L758 … ») : les premiers mots tant que chacun est un identifiant, « et » entre
 * deux ; aucun dès que le texte commence autrement.
 */
function leadingRefs(text: string, refsOf: (text: string) => Ref[]): Ref[] {
  const out: Ref[] = [];
  for (const word of text.trim().split(/\s+/)) {
    if (out.length > 0 && AND_WORDS.has(word.toLowerCase())) continue;
    let end = word.length;
    while (end > 0 && ',;:.'.includes(word[end - 1])) end--;
    const refs = refsOf(word.slice(0, end));
    if (refs.length !== 1) break;
    out.push(refs[0]);
  }
  return out;
}

/**
 * Références qui décident à quels lots appartient un commit : celles de son sujet (`subjectRefs`). Le corps n'en désigne aucun : un identifiant
 * cité dans le corps, dans un commit `registre:` ou ailleurs qu'en tête de la description d'un `plan:`, est un renvoi (L909) ; les mentions en
 * passage (« page équipe (L27) ») et les plages (« L28–L31 ») ne comptent pas dès que la portée désigne les lots.
 */
export function citedRefs(c: Commit, refsOf: (text: string) => Ref[]): Ref[] {
  return subjectRefs(c.subject, refsOf).refs;
}

/** Quels commits d'un lot récurrent lui sont reliés : ceux du passage à faire (défaut), des passages clos seulement, ou de tous. */
type Passes = 'courant' | 'clos' | 'tous';

/** Le commit compte-t-il pour ce lot ? Tous comptent quand on demande les passages clos d'un lot qui n'est pas (ou plus) récurrent. */
const ofPasses = (lot: Lot, c: Commit, passes: Passes) =>
  passes === 'tous' || (passes === 'clos' && !isRecurring(lot)) || commitOfPastPass(lot, c) === (passes === 'clos');

/** `byLot` réduit aux passages demandés des lots récurrents ; un lot dont il ne reste aucun commit en sort. */
function keepPasses(byLot: Map<string, Commit[]>, lots: Lot[], passes: Passes): Map<string, Commit[]> {
  for (const lot of lots) {
    const kept = lot.every === undefined ? undefined : byLot.get(lot.id)?.filter((c) => ofPasses(lot, c, passes));
    if (kept?.length) byLot.set(lot.id, kept);
    else if (kept) byLot.delete(lot.id);
  }
  return byLot;
}

/**
 * `refsOf` lit les références d'un message : `plan.refs`. Un commit d'un passage clos d'un lot récurrent (L1290) n'est ni relié à lui, ni « sans lot » :
 * il ne compte pas dans la revue du passage suivant ; une vue de l'historique les demande par `passes`.
 */
export function linkCommits(lots: Lot[], commits: Commit[], refsOf: (text: string) => Ref[], passes: Passes = 'courant'): Linked {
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
  return { byLot: keepPasses(byLot, lots, passes), orphans, unknown };
}
