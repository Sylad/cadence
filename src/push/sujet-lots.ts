// Les lots d'un commit, lus dans son SUJET, pour la garde de revue au push et la ligne « livré : » de cadence deliver (L806). Un lot n'est jamais pris
// pour le lot homonyme du dépôt courant quand le sujet dit qu'il est celui d'un AUTRE projet (« content(L41): article — lot du plan d'evatosorus »,
// vécu 22-11 : evatosorus L41 contre codex L41), et une citation après le préfixe d'un sujet (« L113: titre … (test L62 R8) », vécu 27-11) n'est pas un lot.
import { scopeOf } from '../plan/link.js';
import type { Ref } from '../plan/plan.js';
import { siblingRefs, type SiblingRef } from './push-review-freres.js';

/** Les lots d'un sujet : ceux du dépôt courant (`local`) et ceux d'un projet frère (`siblings`), à juger sur le plan de ce projet. */
interface SubjectLots {
  local: Ref[];
  siblings: SiblingRef[];
}

/** Types d'un commit d'entretien du plan ou du registre des demandes : hors de sa portée, un identifiant y est un renvoi, pas le lot du commit. */
const UPKEEP_TYPE = /^(plan|registre)!?$/i;
/** Les mots qui, suivis de « de <projet> » ou « d'<projet> », désignent un autre projet : « lot du plan d'evatosorus », « dépôt de pandora ». */
const OWNER_WORDS = new Set(['plan', 'dépôt', 'depot', 'projet', 'repo']);
/** Ponctuation qui colle à un mot : à sa fin (« d'evatosorus), », « de pandora. ») ou à son début (« (dépôt d'evatosorus) »). */
const TRAILING = '),.;:!?»"';
const LEADING = '(«"';

/** Le mot sans la ponctuation qui l'entoure. */
function bare(word: string): string {
  let from = 0;
  let to = word.length;
  while (from < to && LEADING.includes(word[from])) from++;
  while (to > from && TRAILING.includes(word[to - 1])) to--;
  return word.slice(from, to);
}

/** Le projet nommé après le mot `i` : « de <projet> » (deux mots) ou « d'<projet> » (un mot) ; null sinon. */
function ownerAfter(words: string[], i: number): string | null {
  const next = words[i + 1];
  if (next === undefined) return null;
  const elided = /^d['’](.+)$/.exec(bare(next));
  const name = elided ? elided[1] : next === 'de' ? words[i + 2] : undefined;
  const clean = name === undefined ? undefined : bare(name);
  return clean && /^\w[\w.-]*$/.test(clean) ? clean : null;
}

/**
 * Les lots que désigne le sujet, dans le dépôt courant : la portée « type(L24): … » quand elle en cite ; sinon le préfixe d'avant les deux-points
 * (« L113: … », « L1 : … ») quand il en cite ; sinon aucun pour un commit `plan:` ou `registre:` (« registre: D-6 — UXW-41 vérifié, reste UXW-45 ») ;
 * sinon tous ceux du sujet (« fix(qualite): … (L1) », L771).
 */
function localRefs(subject: string, refsOf: (text: string) => Ref[]): Ref[] {
  const scope = scopeOf(subject);
  const scoped = scope === null ? [] : refsOf(scope);
  if (scoped.length) return scoped;
  const colon = subject.indexOf(':');
  if (colon < 0) return refsOf(subject);
  const head = subject.slice(0, colon).split('(')[0].trim();
  const prefixed = refsOf(subject.slice(0, colon));
  if (prefixed.length) return prefixed;
  return UPKEEP_TYPE.test(head) ? [] : refsOf(subject);
}

/** Chaque lot d'un projet une fois. */
const unique = (refs: SiblingRef[]): SiblingRef[] => [...new Map(refs.map((r) => [`${r.project}:${r.lot}`, r])).values()];

/**
 * Les lots d'un sujet de commit, rattachés à leur projet. `isSibling(nom)` dit si un dossier voisin de ce nom porte un plan cadence (le projet courant
 * exclu) : seul un tel nom fait d'une mention en toutes lettres une référence externe, jamais un mot quelconque (« L12 de la vague »).
 * - la portée « content(L41 avatar-pandora): … » (L978) : jugée sur le plan du projet cité, même inconnu (le refus le dit) ;
 * - « … du plan de <projet> », « … du dépôt d'<projet> » dans le sujet : TOUS les lots du sujet sont ceux de ce projet ;
 * - « L41 de <projet> », « L41 d'<projet> » : ce lot-là est celui de ce projet ;
 * - le reste est du dépôt courant (`localRefs`).
 */
export function subjectLots(subject: string, refsOf: (text: string) => Ref[], current: string, isSibling: (name: string) => boolean): SubjectLots {
  const scoped = siblingRefs(subject, refsOf, current);
  const siblings = [...scoped.refs];
  const refs = scoped.subject === '' ? [] : localRefs(scoped.subject, refsOf);
  const words = subject.split(/\s+/).filter(Boolean);
  const external = (name: string | null): name is string => name !== null && name !== current && isSibling(name);
  const whole = words.map((w, i) => (OWNER_WORDS.has(bare(w).toLowerCase()) ? ownerAfter(words, i) : null)).find(external);
  if (whole) return { local: [], siblings: unique([...siblings, ...refs.map((r) => ({ lot: r.lot, project: whole }))]) };
  const owned = new Map<string, string>();
  words.forEach((w, i) => {
    const own = refsOf(bare(w));
    const name = own.length === 1 ? ownerAfter(words, i) : null;
    if (external(name)) owned.set(own[0].lot, name);
  });
  const local = refs.filter((r) => !owned.has(r.lot));
  for (const r of refs) if (owned.has(r.lot)) siblings.push({ lot: r.lot, project: owned.get(r.lot)! });
  return { local, siblings: unique(siblings) };
}
