// Ce qu'un verdict de revue dit, lu par la porte de `raf done` (audit.ts) et par l'historique des revues du plan (plan.ts, L1140).
import { isMap, isSeq, type Document, type YAMLMap } from 'yaml';
import { asVerdict, verdicts } from './plan-read.js';
import { RafError, type Verdict } from './plan-types.js';
import { cleRevue, conforme, nonConforme } from '../../scripts/revue-cle.mjs';

/** Un texte de verdict de revue COMMENCE par « non conforme » / « not compliant » (ponctuation et guillemets d'ouverture admis ; le mot « conforme » dedans ne
 * compte pas) ; « conforme après 1 correction » reste conforme, même s'il cite la formule plus loin. Règle partagée avec cadence run (scripts/revue-cle.mjs). */
export const isNonConformingVerdict = (text: string): boolean => nonConforme(text);

/**
 * L1140 : ce qui fait d'un verdict une revue distincte dans l'historique du plan — la règle de l'escalade de cadence run (scripts/revue-cle.mjs, revue r1) :
 * la revue automatique qu'il cite, sinon le commit relu et les shas des dépôts voisins (un verdict réécrit sur le même commit précise la même revue),
 * sinon son jour et son texte.
 */
export const cleVerdict = (v: Verdict): string => cleRevue(v);

/**
 * L1140 : les revues non conformes remplacées quand `nouveau` prend la place de `ancien`, la liste `avant` déjà au plan comprise. Seul un verdict
 * conforme les efface (revue r1 : « indécis : … » n'efface rien, comme l'escalade de cadence run) ; sinon `ancien`, s'il est non conforme et n'est pas
 * la même revue que `nouveau`, s'y ajoute ; une revue déjà dans la liste, ou la même que `nouveau`, n'y est qu'une fois (un verdict en attente appliqué
 * après un plus récent ne double rien).
 */
export function revuesRemplacees(avant: Verdict[], ancien: Verdict | undefined, nouveau: Verdict): Verdict[] {
  if (conforme(nouveau.verdict)) return [];
  const liste = [...avant, ...(ancien && isNonConformingVerdict(ancien.verdict) ? [ancien] : [])].filter((v) => isNonConformingVerdict(v.verdict));
  const vues = new Set([cleVerdict(nouveau)]);
  return liste.filter((v) => {
    const k = cleVerdict(v), neuve = !vues.has(k);
    vues.add(k);
    return neuve;
  });
}

/**
 * Revue r1 (Codex) : un verdict conforme qui reprend une revue déjà remplacée (même clé qu'une revue de l'historique, autre que la revue courante) est
 * périmé — appliqué en retard depuis le plan en attente, ou rejoué après une coupure : il effacerait l'historique et ouvrirait la porte de raf done sur une
 * revue non conforme plus récente. Rend le refus à dire, ou null.
 */
function verdictPerime(lot: string, avant: Verdict[], ancien: Verdict | undefined, nouveau: Verdict): string | null {
  if (!conforme(nouveau.verdict) || !ancien) return null;
  const k = cleVerdict(nouveau);
  if (k === cleVerdict(ancien) || !avant.some((v) => cleVerdict(v) === k)) return null;
  const sur = (v: Verdict) => (v.commit ? ` sur ${v.commit}` : '');
  return `verdict périmé : la revue de ${lot}${sur(nouveau)} a déjà été remplacée par celle du ${ancien.date}${sur(ancien)} (« ${ancien.verdict} ») — `
    + `rien n'est écrit ; relire le travail courant puis raf review ${lot} "<verdict>"`;
}

const js = (n: unknown): unknown => (isMap(n) || isSeq(n) ? n.toJSON() : n);
const enLigne = (doc: Document, v: unknown) => { const n = doc.createNode(v) as YAMLMap; n.flow = true; return n; };

/**
 * Pose le verdict `entree` sous `cle` (`review` ou `ux`) du nœud du lot ; L1140 : la revue non conforme qu'il remplace va à `prior_reviews`
 * (`prior_ux`), effacé quand il n'en reste aucune (revuesRemplacees).
 */
export function poserVerdict(doc: Document, lot: YAMLMap, cle: 'review' | 'ux', entree: Verdict): void {
  const avant = cle === 'review' ? 'prior_reviews' : 'prior_ux';
  const id = String(lot.get('id')), anciennes = verdicts(js(lot.get(avant))), ancien = asVerdict(js(lot.get(cle)));
  const perime = verdictPerime(id, anciennes, ancien, entree);
  if (perime) throw new RafError(perime);
  const remplacees = revuesRemplacees(anciennes, ancien, entree);
  lot.set(cle, enLigne(doc, entree));
  if (remplacees.length) lot.set(avant, doc.createNode(remplacees.map((v) => enLigne(doc, v))));
  else lot.delete(avant);
}
