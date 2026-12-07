// Les lots d'un commit, lus dans son SUJET, pour la garde de revue au push et la ligne « livré : » de cadence deliver (L806). Un lot n'est jamais pris
// pour le lot homonyme du dépôt courant quand le commit dit qu'il est celui d'un AUTRE projet (« content(L41): article — lot du plan d'evatosorus »,
// vécu 22-11 : evatosorus L41 contre codex L41, la mention étant dans le corps de cc1af3b), et une citation après le préfixe d'un sujet
// (« L113: titre … (test L62 R8) », vécu 27-11) n'est pas un lot.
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
/** Le mot « lot » : « lot du plan d'evatosorus », « lots de pandora » désignent le lot lui-même, pas un sujet qui parlerait de ce projet. */
const LOT_WORDS = new Set(['lot', 'lots']);
/** Ponctuation qui colle à un mot : à sa fin (« d'evatosorus), », « de pandora. ») ou à son début (« (dépôt d'evatosorus) »). */
const TRAILING = '),.;:!?»"';
const LEADING = '(«"';
/** Les guillemets ou accents graves d'une citation, ouvrant → fermant : ce qu'elle dit n'est pas dit par le commit (« un sujet « … lot du plan d'evatosorus » »). */
const QUOTES = new Map([['«', '»'], ['“', '”'], ['"', '"'], ['`', '`']]);

/** Le texte, chaque citation remplacée par une espace ; une citation jamais fermée court jusqu'à la fin. */
function unquoted(text: string): string {
  let out = '';
  let close: string | null = null;
  for (const ch of text) {
    if (close !== null) {
      if (ch === close) close = null;
    } else if (QUOTES.has(ch)) {
      close = QUOTES.get(ch)!;
      out += ' ';
    } else out += ch;
  }
  return out;
}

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
 * Le projet que désigne le mot `i` quand il ouvre une mention de propriétaire : « lot(s) d'<projet> », « lot(s) du plan|dépôt|projet de <projet> » ;
 * avec `loose`, aussi « plan|dépôt|projet de <projet> » sans le mot « lot ». Null sinon.
 */
function ownerAt(words: string[], i: number, loose: boolean): string | null {
  const w = bare(words[i]).toLowerCase();
  if (LOT_WORDS.has(w)) {
    const direct = ownerAfter(words, i);
    if (direct !== null) return direct;
    const link = words[i + 1]?.toLowerCase();
    if ((link === 'du' || link === 'de') && OWNER_WORDS.has(bare(words[i + 2] ?? '').toLowerCase())) return ownerAfter(words, i + 2);
    return null;
  }
  return loose && OWNER_WORDS.has(w) ? ownerAfter(words, i) : null;
}

/**
 * Les lots que désigne le sujet, dans le dépôt courant : la portée « type(L24): … » quand elle en cite ; sinon le préfixe d'avant les deux-points
 * (« L113: … », « L1 : … ») quand il en cite ; sinon aucun pour un commit `plan:` ou `registre:` (« registre: D-6 — UXW-41 vérifié, reste UXW-45 ») ;
 * sinon tous ceux du sujet (« fix(qualite): … (L1) », L771). `explicit` : la portée ou le préfixe les nomment.
 */
function localRefs(subject: string, refsOf: (text: string) => Ref[]): { refs: Ref[]; explicit: boolean } {
  const scope = scopeOf(subject);
  const scoped = scope === null ? [] : refsOf(scope);
  if (scoped.length) return { refs: scoped, explicit: true };
  const colon = subject.indexOf(':');
  if (colon < 0) return { refs: refsOf(subject), explicit: false };
  const head = subject.slice(0, colon).split('(')[0].trim();
  const prefixed = refsOf(subject.slice(0, colon));
  if (prefixed.length) return { refs: prefixed, explicit: true };
  return { refs: UPKEEP_TYPE.test(head) ? [] : refsOf(subject), explicit: false };
}

/** Chaque lot d'un projet une fois. */
const unique = (refs: SiblingRef[]): SiblingRef[] => [...new Map(refs.map((r) => [`${r.project}:${r.lot}`, r])).values()];

/** Les mots d'un texte, citations entre guillemets retirées. */
const wordsOf = (text: string): string[] => unquoted(text).split(/\s+/).filter(Boolean);

/**
 * Les lots d'un commit, rattachés à leur projet. Les lots sont ceux du SUJET ; le sujet et le corps disent à quel projet ils appartiennent.
 * `isSibling(nom)` dit si un dossier voisin de ce nom porte un plan cadence (le projet courant exclu) : seul un tel nom fait d'une mention en toutes
 * lettres une référence externe, jamais un mot quelconque (« L12 de la vague »).
 * - la portée « content(L41 avatar-pandora): … » (L978) : jugée sur le plan du projet cité, même inconnu (le refus le dit) ;
 * - « lot du plan d'<projet> », « lots de <projet> », dans le sujet ou le corps : TOUS les lots du sujet sont ceux de ce projet ;
 * - « L41 de <projet> », « L41 d'<projet> », dans le sujet ou le corps : ce lot-là est celui de ce projet ;
 * - « plan de <projet> », « dépôt d'<projet> » sans le mot « lot » : seulement dans le sujet, et seulement quand ni la portée ni le préfixe ne nomment
 *   les lots (« fix(L5): le hook lit le plan d'evatosorus » reste le L5 d'ici, revue r1) ;
 * - une citation entre guillemets du corps ou du sujet ne compte pas ; le reste est du dépôt courant (`localRefs`).
 */
export function subjectLots(
  subject: string, refsOf: (text: string) => Ref[], current: string, isSibling: (name: string) => boolean, body = '',
): SubjectLots {
  const scoped = siblingRefs(subject, refsOf, current);
  const siblings = [...scoped.refs];
  const { refs, explicit } = scoped.subject === '' ? { refs: [], explicit: false } : localRefs(scoped.subject, refsOf);
  const external = (name: string | null): name is string => name !== null && name !== current && isSibling(name);
  const texts = [{ words: wordsOf(subject), loose: !explicit }, { words: wordsOf(body), loose: false }];
  const whole = texts.flatMap(({ words, loose }) => words.map((_, i) => ownerAt(words, i, loose))).find(external);
  if (whole) return { local: [], siblings: unique([...siblings, ...refs.map((r) => ({ lot: r.lot, project: whole }))]) };
  const owned = new Map<string, string>();
  for (const { words } of texts) {
    words.forEach((w, i) => {
      const own = refsOf(bare(w));
      const name = own.length === 1 ? ownerAfter(words, i) : null;
      if (external(name) && !owned.has(own[0].lot)) owned.set(own[0].lot, name);
    });
  }
  const local = refs.filter((r) => !owned.has(r.lot));
  for (const r of refs) if (owned.has(r.lot)) siblings.push({ lot: r.lot, project: owned.get(r.lot)! });
  return { local, siblings: unique(siblings) };
}
