// L902 (D-39) : les passages avec juges (le court) et les répétitions d'une séquence se jouent en même temps quand le banc de bruit l'admet.
// Le parallèle ne doit pas faire sortir les temps du seuil de bruit : deux bras identiques (A contre A-bis), joués en parallèle, doivent rester
// dans le seuil de temps de leur banc ; sinon le banc complet reste en série pour les critères de temps.
import {
  BARRE_SPEC, BRUIT_MAX, BRUIT_PAIRES, BRUIT_REMESURE_JOURS, BRUIT_VALIDITE_JOURS, banBase, bruitParBanc, datePassage, ecartPaire, mediane, type PassageLu,
} from './verdict.js';

/** Passage A contre A joué en parallèle : compté (banc complet) ou à la main (jamais compté, comme `-bruit-main`). */
export const SUFFIXE_BRUIT_PARALLELE = '-bruit-parallele', SUFFIXE_BRUIT_PARALLELE_MAIN = '-bruit-parallele-main';
/** Bancs joués en même temps par le passage A contre A parallèle, et répétitions par banc : une passe donne BRUIT_PAIRES paires par banc. */
export const PARALLELES_BRUIT = 3, REPETITIONS_BRUIT_PARALLELE = BRUIT_PAIRES;

const JOUR_MS = 86_400_000;
type Paire = { e: number; date: Date; retouche: boolean };

/** Paires A contre A jouées en parallèle par le banc complet (SUFFIXE_BRUIT_PARALLELE), par banc de base, avec la taille du banc. */
export function pairesParalleles(passages: PassageLu[]): Record<string, Paire[]> {
  const paires: Record<string, Paire[]> = {};
  for (const p of passages.filter((x) => x.run.endsWith(SUFFIXE_BRUIT_PARALLELE))) for (const r of p.resultats) {
    const date = datePassage(p.run), e = ecartPaire(r), id = banBase(r.banc);
    if (date && e !== null) paires[id] = [...(paires[id] ?? []), { e, date, retouche: r.taille === 'retouche' }];
  }
  return paires;
}

export type BancParallele = { paires: number; ecart: number | null; seuil: number | null; ok: boolean | null; texte: string };
export type DecisionParallele = { admis: boolean; aRemesurer: boolean; raison: string; bancs: Record<string, BancParallele> };

const nb = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',');

/**
 * Le parallèle est admis pour les passages avec juges et les répétitions des séquences si, sur CHACUN des bancs `ids` (ceux du court) :
 * au moins BRUIT_PAIRES paires A contre A jouées en parallèle par le banc complet, des BRUIT_VALIDITE_JOURS derniers jours, et la médiane
 * de leurs BRUIT_PAIRES derniers écarts sous `seuilParallele` (1,25 ; 1,1 en retouche ; ou le bruit du banc en série, s'il est plus haut).
 * Un banc bruité en série (écart ≥ BRUIT_MAX) a un temps indicatif :
 * le parallèle n'y change rien, il passe. Un seul banc hors seuil ou non mesuré : en série. `aRemesurer` : un banc a moins de BRUIT_PAIRES
 * paires valables ou sa dernière a BRUIT_REMESURE_JOURS jours ou plus (le banc complet rejoue alors la passe A contre A parallèle).
 */
export function decisionParallele(passages: PassageLu[], maintenant: Date, ids: string[]): DecisionParallele {
  const paires = pairesParalleles(passages), bruit = bruitParBanc(passages, maintenant), age = (d: Date) => maintenant.getTime() - d.getTime();
  const bancs: Record<string, BancParallele> = {};
  let aRemesurer = !ids.length;
  for (const id of ids) {
    const valables = (paires[id] ?? []).filter(({ date }) => age(date) <= BRUIT_VALIDITE_JOURS * JOUR_MS).sort((a, b) => a.date.getTime() - b.date.getTime());
    const derniere = valables.at(-1);
    if (valables.length < BRUIT_PAIRES || age(derniere!.date) >= BRUIT_REMESURE_JOURS * JOUR_MS) aRemesurer = true;
    bancs[id] = jugerBanc(id, valables, bruit[id]);
  }
  return { admis: ids.length > 0 && ids.every((id) => bancs[id].ok), aRemesurer, raison: raisonDecision(ids, bancs), bancs };
}

/**
 * Seuil d'admission du parallèle sur un banc (revue L902 : resserré). Le critère de temps tolère `candidat ≤ barre × A` (1,5 ; 1,2 en retouche) :
 * admettre deux A identiques qui s'écartent déjà de toute la barre en parallèle rendrait un vrai recul de temps invisible. Le parallèle ne prend
 * donc que la moitié de la marge, 1 + (barre − 1) / 2 (1,25 ; 1,1 en retouche) ; quand le banc est déjà plus bruité en série (`bruit`),
 * le seuil est ce bruit : le parallèle ne doit pas être plus bruité que la série, dont le verdict relève déjà le seuil d'autant.
 */
export const seuilParallele = (barre: number, bruit: number | undefined): number => Math.max(1 + (barre - 1) / 2, bruit ?? 1);

/** Un banc : non mesuré (moins de BRUIT_PAIRES paires valables), bruité en série (passe), ou la médiane de ses dernières paires contre son seuil. */
function jugerBanc(id: string, valables: Paire[], e: number | undefined): BancParallele {
  const n = valables.length;
  if (n < BRUIT_PAIRES) return { paires: n, ecart: null, seuil: null, ok: null, texte: `${id} : ${n} paire(s) parallèle(s) sur ${BRUIT_PAIRES}` };
  const ecart = mediane(valables.slice(-BRUIT_PAIRES).map((x) => x.e));
  if (e !== undefined && e >= BRUIT_MAX) return { paires: n, ecart, seuil: null, ok: true, texte: `${id} : ${nb(ecart)}, banc bruité en série (${nb(e)}), temps indicatif` };
  const barre = valables.at(-1)!.retouche ? BARRE_SPEC.temps_max_retouche : BARRE_SPEC.temps_max, seuil = seuilParallele(barre, e), ok = ecart <= seuil;
  return { paires: n, ecart, seuil, ok, texte: `${id} : ${nb(ecart)} ${ok ? '≤' : '>'} ${nb(seuil)}` };
}

/** La raison de la décision, avec l'écart et le seuil de chaque banc. */
function raisonDecision(ids: string[], bancs: Record<string, BancParallele>): string {
  const detail = ids.map((id) => bancs[id].texte).join(' ; ');
  if (!ids.length) return 'aucun banc du court sous la racine';
  if (ids.some((id) => bancs[id].ok === null)) return `parallèle non mesuré (${detail}) : le banc complet joue d'abord le banc de bruit en parallèle`;
  if (ids.some((id) => bancs[id].ok === false)) return `le parallèle fait sortir l'écart A contre A du seuil de temps (${detail}) : en série pour les critères de temps`;
  return `écart A contre A en parallèle dans le seuil de chaque banc (${detail})`;
}
