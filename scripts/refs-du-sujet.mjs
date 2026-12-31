// L806, L909, L940 : les lots que désigne un SUJET de commit. La règle vivait dans src/plan/link.ts ; elle est ici pour que la fin d'une fournée et l'audit
// des consignes (scripts/fournee-run.mjs, L1346) la lisent à l'identique. JavaScript sans dépendance de src/ ; sa déclaration est refs-du-sujet.d.mts.

/** Portée d'un sujet « type(L24,L25)! : … » ; null sans parenthèses. */
export function scopeOf(subject) {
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
 * Une seule règle pour `raf commits`, l'audit, la porte de revue, la garde de push, la ligne « livré : » de deliver et les lots sans commit d'une fournée.
 */
export function subjectRefs(subject, refsOf) {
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
function leadingRefs(text, refsOf) {
  const out = [];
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
