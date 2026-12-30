// Ce qu'un verdict de revue dit, lu par la porte de `raf done` (audit.ts) et par l'historique des revues du plan (plan.ts, L1140).
import { isMap, isScalar, isSeq, type Document, type YAMLMap } from 'yaml';
import { asVerdict, verdicts } from './plan-read.js';
import { type Lot, RafError, type Verdict } from './plan-types.js';
import { cleRevue, nonConforme, poser } from '../../scripts/revue-cle.mjs';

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
 * L1140 : l'historique du lot quand `nouveau` prend la place de `ancien` — les revues remplacées, dans l'ordre (scripts/revue-cle.mjs, `poser`, la
 * règle que cadence run rejoue). Revue r2 : une conforme remplacée y reste, et un verdict conforme n'efface plus la liste — le compte des non conformes
 * repart de la dernière conforme (`chaine`), et une conforme rejouée après des revues plus récentes se reconnaît. Une non conforme de la même revue
 * que `nouveau` n'y est qu'une fois (un verdict en attente appliqué après un plus récent ne double rien).
 */
export function revuesRemplacees(avant: Verdict[], ancien: Verdict | undefined, nouveau: Verdict): Verdict[] {
  return poser(avant, ancien, nouveau).avant;
}

/** Le début du refus d'un verdict périmé : `raf attente appliquer` le reconnaît et retire l'écriture de l'attente (revue r2). */
export const VERDICT_PERIME = 'verdict périmé';

/**
 * Revue r1 (Codex) : un verdict conforme qui reprend une revue déjà remplacée (même clé qu'une revue de l'historique, autre que la revue courante) est
 * périmé — appliqué en retard depuis le plan en attente, ou rejoué après une coupure : il ouvrirait la porte de raf done sur une revue non conforme
 * plus récente et remettrait le compte de cadence run à zéro. Rend le refus à dire, ou null.
 */
function verdictPerime(lot: string, avant: Verdict[], ancien: Verdict | undefined, nouveau: Verdict): string | null {
  if (!ancien || !poser(avant, ancien, nouveau).perime) return null;
  const sur = (v: Verdict) => (v.commit ? ` sur ${v.commit}` : '');
  return `${VERDICT_PERIME} : la revue de ${lot}${sur(nouveau)} a déjà été remplacée par celle du ${ancien.date}${sur(ancien)} (« ${ancien.verdict} ») — `
    + `rien n'est écrit ; relire le travail courant puis raf review ${lot} "<verdict>"`;
}
const js = (n: unknown): unknown => (isMap(n) || isSeq(n) ? n.toJSON() : n);
/** En ligne (`{ date: …, verdict: … }`) ; l'heure entre guillemets : `15:02` nu est un nombre pour un lecteur YAML 1.1 (raf.py). */
const enLigne = (doc: Document, v: unknown) => {
  const n = doc.createNode(v) as YAMLMap;
  n.flow = true;
  // L1231 : l'instant aussi (nu, c'est une date pour un lecteur YAML 1.1)
  for (const cle of ['time', 'instant']) {
    const s = n.get(cle, true);
    if (isScalar(s)) s.type = 'QUOTE_DOUBLE';
  }
  return n;
};

/** L1140 r2, L1231 : le verdict avec l'heure locale et l'instant (UTC) où il a été tapé — chacun seulement s'il est connu. */
export function horodate(entree: Verdict, time?: string, instant?: string): Verdict {
  return { ...entree, ...(time ? { time } : {}), ...(instant ? { instant } : {}) };
}

/**
 * Pose le verdict `entree` sous `cle` (`review` ou `ux`) du nœud du lot ; L1140 : la revue qu'il remplace va à `prior_reviews` (`prior_ux`),
 * absent tant qu'aucune n'a été remplacée (revuesRemplacees).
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

/** « revue 2026-12-30 « conforme » (commit abc1234) » : un verdict tel que la note d'un passage clos le garde. */
const dit = (quoi: string, v: Verdict): string => `${quoi} ${v.date} « ${v.verdict} »${v.commit ? ` (commit ${v.commit.slice(0, 7)})` : ''}`;

/**
 * L1290 : ce qu'un lot récurrent garde de son passage clos, dans le champ `pass:` de la note datée (jamais dans son texte, que d'autres commandes
 * lisent par motif) — chaque revue et revue UX (les remplacées d'abord), la livraison, l'acquittement de doc ; vide quand le passage n'a rien de cela.
 */
export function passText(lot: Lot): string {
  const parts = [
    ...(lot.priorReviews ?? []).map((v) => dit('revue', v)), ...(lot.review ? [dit('revue', lot.review)] : []),
    ...(lot.priorUx ?? []).map((v) => dit('revue UX', v)), ...(lot.ux ? [dit('revue UX', lot.ux)] : []),
    ...(lot.delivered ? [`livré le ${lot.delivered.date} (${lot.delivered.sha.slice(0, 7)})`] : []),
    ...(lot.docsOk ? [`doc acquittée le ${lot.docsOk.date} : ${lot.docsOk.reason}`] : []),
  ];
  return parts.join(' ; ');
}
