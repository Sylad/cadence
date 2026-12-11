// Ce qu'un verdict de revue dit, lu par la porte de `raf done` (audit.ts) et par l'historique des revues du plan (plan.ts, L1140).
import { isMap, isSeq, type Document, type YAMLMap } from 'yaml';
import { asVerdict, verdicts } from './plan-read.js';
import type { Verdict } from './plan-types.js';

/** Un texte de verdict de revue COMMENCE par « non conforme » / « not compliant » (ponctuation et guillemets d'ouverture admis ; le mot « conforme » dedans ne
 * compte pas) ; « conforme après 1 correction » reste conforme, même s'il cite la formule plus loin. */
export function isNonConformingVerdict(text: string): boolean {
  return /^[^\p{L}\p{N}]*(?:non[\s-]*conforme|not\s+compliant|non[\s-]*compliant)/iu.test(text);
}

/**
 * L1140 : ce qui fait d'un verdict une revue distincte dans l'historique du plan. Une revue de code est le commit qu'elle a relu (un verdict
 * réécrit sur le même commit précise la même revue) ; sans commit (revue UX, lot sans commit), son jour et son texte : deux verdicts différents
 * du même jour sont deux revues, le même texte réécrit le même jour, la même.
 */
export const cleVerdict = (v: Verdict): string => (v.commit ? `@${v.commit}` : `${v.date}|${v.verdict.trim()}`);

/**
 * L1140 : les revues non conformes remplacées quand `nouveau` prend la place de `ancien`, la liste `avant` déjà au plan comprise. Un verdict
 * conforme les efface (la porte de `raf done` et l'escalade de cadence run comptent depuis la dernière conforme) ; sinon `ancien`, s'il est
 * non conforme et n'est pas la même revue que `nouveau`, s'y ajoute ; une revue déjà dans la liste, ou la même que `nouveau`, n'y est qu'une fois
 * (un verdict en attente appliqué après un plus récent ne double rien).
 */
export function revuesRemplacees(avant: Verdict[], ancien: Verdict | undefined, nouveau: Verdict): Verdict[] {
  if (!isNonConformingVerdict(nouveau.verdict)) return [];
  const liste = [...avant, ...(ancien && isNonConformingVerdict(ancien.verdict) ? [ancien] : [])].filter((v) => isNonConformingVerdict(v.verdict));
  const vues = new Set([cleVerdict(nouveau)]);
  return liste.filter((v) => {
    const k = cleVerdict(v), neuve = !vues.has(k);
    vues.add(k);
    return neuve;
  });
}

const js = (n: unknown): unknown => (isMap(n) || isSeq(n) ? n.toJSON() : n);
const enLigne = (doc: Document, v: unknown) => { const n = doc.createNode(v) as YAMLMap; n.flow = true; return n; };

/**
 * Pose le verdict `entree` sous `cle` (`review` ou `ux`) du nœud du lot ; L1140 : la revue non conforme qu'il remplace va à `prior_reviews`
 * (`prior_ux`), effacé quand il n'en reste aucune (revuesRemplacees).
 */
export function poserVerdict(doc: Document, lot: YAMLMap, cle: 'review' | 'ux', entree: Verdict): void {
  const avant = cle === 'review' ? 'prior_reviews' : 'prior_ux';
  const remplacees = revuesRemplacees(verdicts(js(lot.get(avant))), asVerdict(js(lot.get(cle))), entree);
  lot.set(cle, enLigne(doc, entree));
  if (remplacees.length) lot.set(avant, doc.createNode(remplacees.map((v) => enLigne(doc, v))));
  else lot.delete(avant);
}
