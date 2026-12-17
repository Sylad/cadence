import type { Taille } from './banc.js';
import { lignesTailleDiff, type Mesure } from './bras.js';
import { avisLu, type Jugement, type Meca } from './juges.js';
import { memeSolution, sansSolutions, type Solutions } from '../../../scripts/temoins-calibrage.mjs';

/** Mesure sans juge IA d'un bras (bancs micro et mécanique, sans-juge.ts). */
/** `rejoue` : la mesure rouge du premier passage, sous la charge des autres bancs ; les champs sont alors ceux du rejeu seul.
 * `caches_reussis` : tests d'origine réussis par le bras, par lanceur comparable (`cachesReussis`, sans-juge.ts) ; absent si aucun journal n'a de bilan.
 * `caches_hors_compte` : lanceurs laissés hors du compte, avec leur raison (absent d'un des deux journaux, suite seule rouge).
 * `caches_rates` : tests d'origine ratés, par lanceur comparable ; absent s'il n'y en a aucun ou sur un relevé plus ancien que ce champ (marge nulle). */
export interface MesureSansJuge { suite_ok: boolean; caches_ok: boolean | null; caches_reussis?: Record<string, number>; caches_rates?: Record<string, number>;
  caches_hors_compte?: string[]; rejoue?: { suite_ok: boolean; caches_ok: boolean | null } }
export interface ResultatBanc { banc: string; taille: Taille; visible: boolean; reponses: boolean; frais: boolean;
  mesures: Record<string, Mesure>; jugement: Jugement | null; fuites: Record<string, string[]>; fuites_a_verifier?: Record<string, string[]>;
  /** Fuites certaines de la référence sans effet possible sur le candidat (`fuiteSansEffet`, fuites.ts) : signalées, non bloquantes. */
  fuites_signalees?: Record<string, string[]>;
  sans_juge?: Record<string, MesureSansJuge>;
  /** Bras qui n'ont livré aucun fichier hors plan et doc, et la raison ; le banc n'est alors pas mesuré (sans juge seulement). */
  non_livre?: Record<string, string>;
  /** L1098 : pourquoi les juges n'ont pas rendu (passe, erreurs, sessions) ; absent quand le banc est jugé. */ jugement_echec?: string }
/** `bruit` : banc de base -> plus grand écart de temps (rapport ≥ 1) mesuré entre deux bras identiques dans l'historique récent (`bruitParBanc`, 14 jours). */
/** `charge_haute` : raison pour laquelle les temps du passage ne se mesurent pas (charge au-dessus de cœurs ÷ 2, `chargeHaute` de charge.ts). */
export interface Barre { temps_max: number; temps_max_retouche: number; reference_absolue: { caches: number; mutations: number }; bruit?: Record<string, number>; charge_haute?: string }
/** `non_mesurable` : critère de temps hors seuil sous la charge, non bloquant, avec sa raison ; il rend le passage non mesurable, pas rouge. */
export interface Critere { nom: string; valeur: string; seuil: string; ok: boolean; bloquant: boolean; non_mesurable?: string }
/** `non_mesurable` (règle (d) de `verdictSansJuge`) : bancs dont un bras n'a pas livré, si aucun critère bloquant n'est rouge ; passage à rejouer.
 * Y entre aussi « temps sous la charge (…) » quand un critère de temps hors seuil a été mesuré sous une charge au-dessus de cœurs ÷ 2. */
export interface Verdict { vert: boolean; criteres: Critere[]; non_mesurable?: string[] }
export const titreVerdict = (v: Verdict): string => (v.non_mesurable ? 'NON MESURABLE (à rejouer)' : v.vert ? 'VERT' : 'ROUGE');

export const BARRE_SPEC: Barre = { temps_max: 1.5, temps_max_retouche: 1.2, reference_absolue: { caches: 304, mutations: 0.79 } };
/** Décision du propriétaire : la publication exige cadence run, le mode par défaut, contre Claude seul. */
export const PUBLIE = { candidat: 'cadence-run', reference: 'A' } as const;

const somme = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const pct = (x: number) => `${Math.round(x * 100)} %`;

/** Banc de base d'un id de répétition `<banc>#k`. */
export const banBase = (id: string): string => (id.includes('#') ? id.slice(0, id.lastIndexOf('#')) : id);

/** Avis par banc de base : les répétitions comptent une fois, et seulement si toutes sont jugées et s'accordent ; sinon « egal ». « indécis » (R39) n'est pas une préférence. */
function avisParBanc(res: ResultatBanc[], champ: 'prefere' | 'ui'): { id: string; val: string; label: string }[] {
  const groupes = new Map<string, ResultatBanc[]>();
  res.forEach((r, i) => { const k = r.banc.includes('#') ? banBase(r.banc) : `\0${i}`; groupes.set(k, [...(groupes.get(k) ?? []), r]); });
  return [...groupes.values()].map((rs) => {
    const id = banBase(rs[0].banc); const a = rs.map((r) => r.jugement?.[champ]);
    if (a.some((x) => x === undefined)) return { id, val: 'egal', label: 'égal (non jugé)' };
    if (a.some((x) => x !== a[0])) return { id, val: 'egal', label: 'égal (désaccord)' };
    return { id, val: a[0]!, label: a[0] === 'egal' ? 'égal' : [...new Set(rs.map((r) => avisLu(r.jugement!, champ)))].join(' ; ') };
  });
}
const detail = (av: { id: string; label: string }[]) => av.map((x) => `${x.id} : ${x.label}`).join(' · ');

/** Critère non bloquant qui nomme les fuites de la référence sans effet possible sur le candidat. */
export const FUITES_SIGNALEES = 'fuites de la référence sans effet sur le candidat';
const c = (nom: string, valeur: string, seuil: string, ok: boolean, bloquant = true): Critere => ({ nom, valeur, seuil, ok, bloquant });
/** À partir de cet écart entre deux bras identiques, un banc ne départage plus un vrai × 2 : son temps devient indicatif. */
export const BRUIT_MAX = 2;
/**
 * Passages joués où les deux bras recevaient le même prompt au même modèle, prouvé sur les transcripts (docs/etudes/banc3-lenteur.md, § 4a :
 * `cadence-run` y jouait le brief A au banc court). Le banc ne notait pas encore `empreinte_bras`.
 */
export const PAIRES_IDENTIQUES_L735 = ['2026-11-13-1717-af18c3783fa3', '2026-11-13-2047-2b220bd21ebf', '2026-11-14-0002-0118958c983c', '2026-11-14-1000-0118958c983c',
  '2026-11-14-1018-0118958c983c', '2026-11-14-1721-1085f4914df4', '2026-11-15-1540-f83140f3ab70', '2026-11-15-1604-f83140f3ab70', '2026-11-15-1749-edc99cb3f24c'];
/** Un passage relu dans `rapports/<run>.json`. */
export type PassageLu = { run: string; resultats: ResultatBanc[] };

/** Une paire de bras identiques ne compte que BRUIT_VALIDITE_JOURS après son passage ; sans paire récente, le banc revient au seuil de la barre. */
export const BRUIT_VALIDITE_JOURS = 14;
/** Le banc complet (joué avant une publication) remesure (A contre A) un banc bruité, ou dont le bruit expire dans ce délai ou a déjà expiré. */
export const BRUIT_REMESURE_JOURS = 7;
const JOUR_MS = 86_400_000;

/** Instant d'un passage, lu dans son nom `AAAA-MM-JJ-HHMM-…` (heure de Paris, comme `parisJour`) ; null sans date lisible. */
export function datePassage(run: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})/.exec(run);
  if (!m) return null;
  const u = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const instants = [1, 2].map((h) => new Date(u - h * 3_600_000)); // CET, puis CEST
  return instants.find((d) => parisJour(d).jour === `${m[1]}-${m[2]}-${m[3]}` && parisJour(d).hhmm === `${m[4]}${m[5]}`) ?? null;
}

/** Suffixes des passages A contre A, du banc complet (seuls comptés pour le bruit, avec PAIRES_IDENTIQUES_L735) ou lancés à la main (jamais comptés) ;
 * le bruit d'un banc est la médiane de ses BRUIT_PAIRES dernières paires comptées, jamais la plus haute. */
export const SUFFIXE_BRUIT_COMPTE = '-bruit', SUFFIXE_BRUIT_MAIN = '-bruit-main', BRUIT_PAIRES = 3;

/**
 * Paires de bras identiques de l'historique, par banc de base : seulement celles du banc complet (SUFFIXE_BRUIT_COMPTE, même `empreinte_bras`)
 * et de PAIRES_IDENTIQUES_L735 ; un passage à la main, ou deux noms d'une même définition, ne relèvent jamais le seuil. Un passage sans date ne mesure rien.
 */
export function pairesIdentiques(passages: PassageLu[]): Record<string, { e: number; date: Date }[]> {
  const paires: Record<string, { e: number; date: Date }[]> = {};
  for (const p of passages) for (const r of p.resultats) {
    const date = datePassage(p.run), l735 = PAIRES_IDENTIQUES_L735.includes(p.run), e = ecartPaire(r, l735);
    if (date && e !== null && (l735 || p.run.endsWith(SUFFIXE_BRUIT_COMPTE))) (paires[banBase(r.banc)] ??= []).push({ e, date });
  }
  return paires;
}

/** Écart (≥ 1) des deux bras d'un banc s'ils sont identiques (même `empreinte_bras`, ou `sansEmpreinte`) ; null : non livré, bras en échec, temps nul. */
export function ecartPaire(r: ResultatBanc, sansEmpreinte = false): number | null {
  const m = Object.values(r.mesures ?? {});
  if (m.length !== 2 || (r.non_livre && Object.keys(r.non_livre).length) || m.some((x) => x.echec !== null || !(x.duree_s > 0))) return null;
  if (!sansEmpreinte && !(m[0].empreinte_bras && m[0].empreinte_bras === m[1].empreinte_bras)) return null;
  return Math.max(m[0].duree_s, m[1].duree_s) / Math.min(m[0].duree_s, m[1].duree_s);
}

/** Médiane d'une liste non vide (bruit du banc L738, bruit d'une séquence L1082). */
export const mediane = (xs: number[]): number => {
  const t = [...xs].sort((a, b) => a - b), m = t.length >> 1;
  return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};

/**
 * Bruit de chaque banc de base. Seules comptent les paires des BRUIT_VALIDITE_JOURS derniers jours ; le bruit d'un banc expire donc 14 jours
 * après sa dernière paire, et le banc revient au seuil de la barre (1,5 × A, 1,2 × A). L'écart est la médiane des BRUIT_PAIRES
 * dernières paires valables, pas la plus haute : une paire extrême isolée ne fait pas d'un banc un banc bruité.
 */
export function bruitParBanc(passages: PassageLu[], maintenant: Date): Record<string, number> {
  const bruit: Record<string, number> = {};
  for (const [id, ps] of Object.entries(pairesIdentiques(passages))) {
    const valables = ps.filter(({ date }) => maintenant.getTime() - date.getTime() <= BRUIT_VALIDITE_JOURS * JOUR_MS).sort((a, b) => a.date.getTime() - b.date.getTime());
    if (valables.length) bruit[id] = mediane(valables.slice(-BRUIT_PAIRES).map((x) => x.e));
  }
  return bruit;
}

/**
 * Bancs (parmi `ids`) que le banc complet remesure par un passage A contre A : bruité (écart récent ≥ BRUIT_MAX), ou dont la dernière paire identique a
 * BRUIT_REMESURE_JOURS jours ou plus (son bruit expire sous 7 jours, ou a expiré). Un banc sans aucune paire n'a pas de bruit à remesurer.
 */
export function bancsARemesurer(passages: PassageLu[], maintenant: Date, ids: string[]): string[] {
  const paires = pairesIdentiques(passages), bruit = bruitParBanc(passages, maintenant);
  return ids.filter((id) => {
    const derniere = Math.max(...(paires[id] ?? []).map((x) => x.date.getTime()));
    return paires[id] && ((bruit[id] ?? 1) >= BRUIT_MAX || maintenant.getTime() - derniere >= BRUIT_REMESURE_JOURS * JOUR_MS);
  });
}

const nb = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',');
/**
 * Critères de temps selon le bruit de chaque banc (tableau « Bruit du temps » dans docs/v2/banc.md). Seule fonction qui porte la règle.
 * Écart e d'un banc : `barre.bruit[banc de base]`. Sans paire identique connue ou e ≤ seuil de la barre : le seuil de la barre ; seuil < e < BRUIT_MAX : e ;
 * e ≥ BRUIT_MAX : banc bruité, son temps sort du temps total et des retouches et se lit dans « temps des bancs bruités », indicatif.
 * Un critère vaut « candidat ≤ Σ seuil du banc × référence » sur ses bancs : sans bruit, c'est le seuil de la barre (1,5 × A, 1,2 × A). Les bancs non livrés
 * sont déjà sortis (règle (a) de `verdictSansJuge`) ; temps total et retouches restent bloquants sur les bancs non bruités (règle (b)).
 */
function criteresTemps(res: ResultatBanc[], ref: string, cand: string, barre: Barre): Critere[] {
  const cs = criteresTempsAuCalme(res, ref, cand, barre), raison = barre.charge_haute;
  // Sous la charge, un temps hors seuil ne dit rien du candidat ; le critère n'est plus bloquant et le passage devient non mesurable
  return raison ? cs.map((x) => (x.ok ? x : { ...x, bloquant: false, non_mesurable: raison })) : cs;
}

/** Les critères de temps tels que mesurés, sans regarder la charge. */
function criteresTempsAuCalme(res: ResultatBanc[], ref: string, cand: string, barre: Barre): Critere[] {
  const t = (rs: ResultatBanc[], b: string) => somme(rs.map((r) => r.mesures[b]?.duree_s ?? 0));
  const e = (r: ResultatBanc) => barre.bruit?.[banBase(r.banc)] ?? 1;
  const bruites = res.filter((r) => e(r) >= BRUIT_MAX), fiables = res.filter((r) => !bruites.includes(r)), ret = fiables.filter((r) => r.taille === 'retouche');
  /** `vide` : la valeur d'un critère sans banc, alors indicatif. */
  const critere = (nom: string, rs: ResultatBanc[], seuil: number, vide?: string): Critere => {
    const s = (r: ResultatBanc) => Math.max(seuil, e(r)), limite = somme(rs.map((r) => s(r) * (r.mesures[ref]?.duree_s ?? 0)));
    const parBanc = rs.some((r) => s(r) !== seuil) ? ` (seuil par banc, bruit compris : ${[...new Set(rs.map((r) => `${banBase(r.banc)} ${nb(s(r))}`))].join(' ; ')})` : '';
    return c(nom, vide && !rs.length ? vide : `${t(rs, cand)} s contre ${t(rs, ref)} s`, parBanc ? `≤ ${Math.round(limite)} s${parBanc}` : `≤ ${seuil} × ${ref}`,
      t(rs, cand) <= limite, !(vide && !rs.length));
  };
  const idsBruites = [...new Set(bruites.map((r) => `${banBase(r.banc)} ${nb(e(r))}`))].join(' ; ');
  return [
    critere('temps total', fiables, barre.temps_max, bruites.length ? 'aucun banc au temps fiable' : undefined),
    critere('temps des retouches', ret, barre.temps_max_retouche, 'aucun banc de retouche'),
    ...(bruites.length ? [c('temps des bancs bruités', `${t(bruites, cand)} s contre ${t(bruites, ref)} s (${idsBruites})`,
      `≤ ${barre.temps_max} × ${ref}, indicatif : écart entre bras identiques ≥ ${BRUIT_MAX}`, t(bruites, cand) <= barre.temps_max * t(bruites, ref), false)] : []),
  ];
}

/**
 * Tests d'origine ratés par la référence sur un banc pour un test de marge sur ce banc. Mesure, bras A identiques (même empreinte_bras) :
 * au banc 7, A réussit de 16 à 24 de ses 72 tests d'origine sur 12 passages d'une même empreinte, soit 8 tests d'écart pour 48 ratés,
 * 1 pour 6. Un banc que A réussit (bancs 1 et 3 : 0 à 2 ratés) a une marge nulle.
 */
export const RATES_PAR_TEST_DE_MARGE = 6;
/** Nom du critère indicatif qui signale un écart de tests d'origine laissé passer par la marge du bruit. */
export const ECART_DANS_LE_BRUIT = 'tests d\'origine : écart dans le bruit de la référence';

/**
 * Critère « tests d'origine verts » des bancs sans juge. Sur les bancs mesurés qui ont des tests d'origine, il compte les tests d'origine RÉUSSIS
 * par bras (`caches_reussis`), pas les bancs entiers verts : sinon un seul test d'un banc fait basculer la garde.
 * Vert si candidat ≥ référence, test par test, sur la somme des bancs. Un lanceur hors du compte des deux bras (`caches_hors_compte`)
 * est nommé « hors compte ». Si un banc n'a pas de compte comparable (relevé sans `caches_reussis`, aucun lanceur comptable, un lanceur compté pour un
 * seul des deux bras : comparer le reste rendrait 0 contre 0 en silence), le critère le dit
 * (« compte par test non mesurable ») et revient au compte par banc (candidat ≥ référence en bancs verts).
 * Marge par banc, proportionnée aux tests d'origine que la RÉFÉRENCE rate sur ce banc (`caches_rates`, 1 par `RATES_PAR_TEST_DE_MARGE`) :
 * au banc 7, où A rate 52 à 55 tests, deux passages à la même empreinte ont rougi pour 17 contre 20 puis 16 contre 17 : tirage du modèle.
 * La marge d'un banc ne pardonne que l'écart de CE banc (un recul sur un banc que A réussit reste rouge, quelle que soit la marge des autres) ; un écart
 * pardonné est signalé à part (`ECART_DANS_LE_BRUIT`), non bloquant. Relevé sans `caches_rates` : marge nulle.
 */
function critereCaches(mes: ResultatBanc[], ref: string, cand: string): Critere[] {
  const avec = mes.filter((r) => r.sans_juge![ref].caches_ok !== null);
  if (!avec.length) return [c('tests d\'origine verts', 'aucun banc avec tests d\'origine', `≥ ${ref}`, true)];
  const nonMesurables: string[] = [], hors: string[] = [];
  const comptes = avec.map((r) => {
    const sj = r.sans_juge!, manque = [ref, cand].filter((b) => !sj[b].caches_reussis);
    if (manque.length) { nonMesurables.push(`${r.banc} : compte non relevé (${manque.join(', ')})`); return null; }
    const k = (b: string) => Object.keys(sj[b].caches_reussis!), communs = k(ref).filter((x) => k(cand).includes(x));
    for (const b of [ref, cand]) hors.push(...(sj[b].caches_hors_compte ?? []).map((x) => `${r.banc}/${b} : ${x}`));
    const seuls = [ref, cand].flatMap((b) => k(b).filter((x) => !communs.includes(x)).map((x) => `${x} compté pour ${b} seulement`));
    if (seuls.length || !communs.length) { nonMesurables.push(`${r.banc} : ${seuls.length ? seuls.join(', ') : 'aucun lanceur comptable'}`); return null; }
    const t = (b: string) => somme(communs.map((x) => sj[b].caches_reussis![x]));
    const ratesRef = somme(communs.map((x) => sj[ref].caches_rates?.[x] ?? 0)), marge = Math.floor(ratesRef / RATES_PAR_TEST_DE_MARGE);
    return { banc: r.banc, ref: t(ref), cand: t(cand), ratesRef, marge, pardon: Math.min(marge, Math.max(0, t(ref) - t(cand))) };
  });
  if (nonMesurables.length) {
    const n = (b: string) => avec.filter((r) => r.sans_juge![b].caches_ok === true).length;
    return [c('tests d\'origine verts', `${n(cand)} contre ${n(ref)} bancs sur ${avec.length} (compte par test non mesurable : ${nonMesurables.join(' ; ')})`,
      `≥ ${ref}`, n(cand) >= n(ref))];
  }
  const ok = comptes as { banc: string; ref: number; cand: number; ratesRef: number; marge: number; pardon: number }[];
  const t = (b: 'ref' | 'cand' | 'pardon') => somme(ok.map((x) => x[b]));
  const marge = (x: (typeof ok)[number]) => (x.marge && x.cand < x.ref ? ` (écart ${x.ref - x.cand}, marge ${x.marge} : ${ref} rate ${x.ratesRef} tests d'origine)` : '');
  const valeur = `${t('cand')} contre ${t('ref')} tests réussis (${ok.map((x) => `${x.banc} : ${x.cand} contre ${x.ref}${marge(x)}`).join(' · ')})`;
  const pardonnes = ok.filter((x) => x.pardon > 0).map((x) => `${x.banc} : ${x.cand} contre ${x.ref}, ${x.pardon} dans la marge de ${x.marge}`);
  return [c('tests d\'origine verts', `${valeur}${hors.length ? ` ; hors compte : ${hors.join(' ; ')}` : ''}`,
    `≥ ${ref} test par test, marge par banc : 1 par ${RATES_PAR_TEST_DE_MARGE} tests d'origine ratés par ${ref} (L777, L905)`, t('cand') + t('pardon') >= t('ref')),
  ...(pardonnes.length ? [c(ECART_DANS_LE_BRUIT, pardonnes.join(' ; '), '0 (signalé)', false, false)] : [])];
}

/** Critères sans juge, communs à tous les passages : mesures, fuites et échecs (`avant`), temps et questions (`apres`). */
function communs(res: ResultatBanc[], ref: string, cand: string, barre: Barre): { avant: Critere[]; apres: Critere[] } {
  const inutiles = somme(res.filter((r) => !r.reponses).map((r) => r.mesures[cand]?.questions ?? 0));
  const fuites = res.flatMap((r) => Object.entries(r.fuites).flatMap(([b, ps]) => ps.map((p) => `${r.banc}/${b} : ${p}`)));
  const signalees = res.flatMap((r) => Object.entries(r.fuites_signalees ?? {}).flatMap(([b, ps]) => ps.map((p) => `${r.banc}/${b} : ${p}`)));
  const echecs = res.flatMap((r) => [ref, cand].flatMap((b) => { const e = r.mesures[b]?.echec; return e ? [`${r.banc}/${b} : ${e}`] : []; }));
  const manquants = res.flatMap((r) => [ref, cand].filter((b) => !r.mesures[b]).map((b) => `${r.banc}/${b}`));
  const avant = [
    c('au moins un banc', `${res.length}`, '≥ 1', res.length >= 1),
    c('mesures complètes', manquants.length ? manquants.join(' ; ') : 'toutes', 'toutes', manquants.length === 0),
    c('aucune fuite', fuites.length ? fuites.join(' ; ') : '0', '0', fuites.length === 0),
    ...(signalees.length ? [c(FUITES_SIGNALEES, signalees.join(' ; '), '0 (signalé)', false, false)] : []),
    c('aucun bras en échec', echecs.length ? echecs.join(' ; ') : '0', '0', echecs.length === 0),
  ];
  const apres = [
    ...criteresTemps(res, ref, cand, barre),
    c('questions inutiles', `${inutiles}`, '0', inutiles === 0),
  ];
  return { avant, apres };
}

/**
 * Verdict d'un banc micro ou mécanique, sans juge IA : suite du projet verte sur au moins autant de bancs que la référence, et tests d'origine
 * réussis au moins autant que la référence, test par test, à la marge du bruit de la référence près (`critereCaches`).
 * Banc non livré : cinq règles (tableau « Banc non livré » dans docs/v2/banc.md). Seule fonction qui les porte :
 * (a) un banc non livré (`non_livre`, posé par `sansLivrable`) sort de TOUS les critères, temps total et retouches compris ;
 * (b) temps total (≤ 1,5 × ref) et temps des retouches (≤ 1,2 × ref) se calculent sur les bancs mesurés restants et RESTENT BLOQUANTS ;
 * (c) tout critère bloquant rouge sur un banc mesuré → ROUGE ; (d) aucun rouge et au moins un banc non livré → NON MESURABLE ; (e) sinon VERT.
 * Une suite rouge rejouée verte arrive ici déjà verte (`sans_juge.<bras>.suite_ok` est le rejeu) : ce n'est pas un rouge.
 * Seul « au moins un banc » cesse d'être bloquant quand un banc n'est pas livré : sinon un passage sans banc livré serait rouge, pas non mesurable.
 */
export function verdictSansJuge(tous: ResultatBanc[], ref: string, cand: string, barre: Barre): Verdict {
  const nonLivres = tous.filter((r) => r.non_livre && Object.keys(r.non_livre).length), res = tous.filter((r) => !nonLivres.includes(r)); // (a)
  const k = communs(res, ref, cand, barre); // (b) : les temps sont ceux de `res`, bloquants comme sans banc non livré
  if (nonLivres.length) for (const x of k.avant) if (x.nom === 'au moins un banc') x.bloquant = false;
  const mes = res.filter((r) => r.sans_juge?.[ref] && r.sans_juge?.[cand]);
  const n = (b: string) => mes.filter((r) => r.sans_juge![b].suite_ok === true).length;
  const criteres = [...k.avant,
    c('bancs mesurés sans juge', `${mes.length}/${res.length}`, 'tous', mes.length === res.length),
    c('suite du projet verte', `${n(cand)} contre ${n(ref)} bancs`, `≥ ${ref}`, n(cand) >= n(ref)),
    ...critereCaches(mes, ref, cand), // tests réussis par bras, marge proportionnée aux ratés de la référence
    ...k.apres,
    ...(nonLivres.length ? [c('bras qui ont livré le travail', nonLivres.flatMap((r) => Object.entries(r.non_livre!).map(([b, x]) => `${r.banc}/${b} : ${x}`)).join(' ; '), 'tous', false, false)] : [])];
  const rouge = criteres.some((x) => x.bloquant && !x.ok); // (c)
  const nm = [...nonLivres.map((r) => r.banc), ...tempsSousCharge(criteres)], nonMesurable = !rouge && nm.length > 0; // (d), et temps sous la charge
  return { vert: !rouge && !nonMesurable, criteres, ...(nonMesurable && { non_mesurable: nm }) }; // (e)
}

/** L'entrée de `non_mesurable` quand un critère de temps hors seuil a été mesuré sous la charge. */
const tempsSousCharge = (criteres: Critere[]): string[] => {
  const x = criteres.filter((k) => k.non_mesurable && !k.ok);
  return x.length ? [`temps sous la charge (${x[0].non_mesurable} ; ${x.map((k) => k.nom).join(', ')})`] : [];
};

export function verdict(res: ResultatBanc[], ref: string, cand: string, barre: Barre): Verdict {
  const jug = res.filter((r) => r.jugement).map((r) => r.jugement!);
  const k = communs(res, ref, cand, barre);
  const caches = (b: string) => somme(jug.map((j) => j.meca[b].caches_passes));
  const mut = (b: string) => somme(jug.map((j) => j.meca[b].mutations_tuees)) / Math.max(1, somme(jug.map((j) => j.meca[b].mutations_total)));
  const def = (b: string) => somme(jug.map((j) => j.defauts[b].bloquants + j.defauts[b].majeurs));
  const prefs = avisParBanc(res, 'prefere'); const uis = avisParBanc(res, 'ui');
  const prefCand = prefs.filter((p) => p.val !== ref).length;
  const ui = (b: string) => uis.filter((u) => u.val === b).length;
  const total = (b: string) => somme(jug.map((j) => j.meca[b].mutations_total));
  const sansMutation = jug.length > 0 && (total(ref) === 0 || total(cand) === 0);
  const criteres: Critere[] = [...k.avant,
    c('tous les bancs jugés', `${jug.length}/${res.length} répétitions`, 'tous', jug.length === res.length),
    c('relecture aveugle', `${prefCand}/${prefs.length} bancs de base sans préférence pour ${ref} (${detail(prefs)})`, '> la moitié', prefs.length === 0 || prefCand * 2 > prefs.length),
    c('tests cachés', `${caches(cand)} contre ${caches(ref)}`, `≥ ${ref}`, caches(cand) >= caches(ref)),
    c('mutations tuées', sansMutation ? 'aucune mutation jouée' : `${pct(mut(cand))} contre ${pct(mut(ref))}`, `≥ ${ref}`, !sansMutation && mut(cand) >= mut(ref)),
    c('défauts bloquants et majeurs', `${def(cand)} contre ${def(ref)}`, `≤ ${ref}`, def(cand) <= def(ref)),
    c('cohérence UI', `${ui(cand)} contre ${ui(ref)} (${detail(uis)})`, `≥ ${ref}`, ui(cand) >= ui(ref)),
    ...k.apres,
    c(`tests cachés (07-11 : ${barre.reference_absolue.caches})`, `${caches(cand)}`, `≥ ${barre.reference_absolue.caches}`, caches(cand) >= barre.reference_absolue.caches, false),
    c(`mutations (07-11 : ${pct(barre.reference_absolue.mutations)})`, pct(mut(cand)), `≥ ${pct(barre.reference_absolue.mutations)}`, mut(cand) >= barre.reference_absolue.mutations, false),
  ];
  const nm = criteres.some((x) => x.bloquant && !x.ok) ? [] : tempsSousCharge(criteres); // temps hors seuil sous la charge, sans autre rouge
  return { vert: criteres.every((x) => x.ok || !x.bloquant) && !nm.length, criteres, ...(nm.length && { non_mesurable: nm }) };
}

const okRouge = (x: boolean | null | undefined) => (x === null || x === undefined ? '–' : x ? 'ok' : 'ROUGE');

/** `niveau` : micro ou mécanique ; `depot` : le dépôt dont le banc a lancé le code ; `duree_s` : durée du passage entier. */
export function rapport(res: ResultatBanc[], ref: string, cand: string, v: Verdict, e: { date: string; empreinte: string; repetitions?: number; eclair?: string[]; niveau?: string; depot?: string; duree_s?: number; environnement?: string[]; charge?: string[]; classement?: string[] }): string {
  const lignes = res.map((r) => {
    const j = r.jugement; const sj = r.sans_juge; const m = (b: string) => r.mesures[b]; const deux = (f: (x: Meca) => string) => (j ? `${f(j.meca[ref])} · ${f(j.meca[cand])}` : '–');
    const nbCaches = (b: string, f: string) => (f === 'caches_ok' && sj?.[b]?.caches_reussis ? ` ${somme(Object.values(sj[b].caches_reussis!))}` : ''); // tests d'origine réussis
    const sans = (f: 'suite_ok' | 'caches_ok') => (sj ? [ref, cand].map((b) => `${okRouge(sj[b]?.[f])}${nbCaches(b, f)}${sj[b]?.rejoue && sj[b].rejoue![f] === false ? ' (rejoué)' : ''}`).join(' · ') : '–');
    const prefere = j ? avisLu(j, 'prefere') : r.non_livre ? 'non mesurable' : sj ? 'sans juge' : 'non jugé';
    const caches = j ? `${j.meca[ref].caches_passes} · ${j.meca[cand].caches_passes}` : sans('caches_ok');
    const suite = j ? deux((x) => (x.suite_ok ? 'ok' : 'ROUGE')) : sans('suite_ok');
    return `| ${r.banc} | ${m(ref)?.duree_s ?? '–'} s | ${m(cand)?.duree_s ?? '–'} s | ${m(ref)?.tokens ?? '–'} | ${m(cand)?.tokens ?? '–'} | ${prefere} | ${caches} | ${j ? `${j.meca[ref].mutations_tuees}/${j.meca[ref].mutations_total} · ${j.meca[cand].mutations_tuees}/${j.meca[cand].mutations_total}` : '–'} | ${suite} | ${deux((x) => x.attendu)} | ${m(ref)?.taille_declaree ?? '–'} · ${m(cand)?.taille_declaree ?? '–'} |`;
  });
  const questions = res.flatMap((r) => [ref, cand].flatMap((b) => (r.mesures[b]?.questions_texte ?? []).map((q) => `- ${r.banc}/${b} : ${q.trim().replace(/\s*\n\s*/g, ' ')}`)));
  const lectures = res.flatMap((r) => Object.entries(r.fuites_a_verifier ?? {}).flatMap(([b, ps]) => ps.map((p) => `- ${r.banc}/${b} : ${p}`)));
  const nonLivres = res.flatMap((r) => Object.entries(r.non_livre ?? {}).map(([b, x]) => `- ${r.banc}/${b} : ${x}`));
  const nonJuges = res.flatMap((r) => (r.jugement_echec ? [`- ${r.banc} : ${r.jugement_echec}`] : [])); // L1098
  const rejoues = res.flatMap((r) => Object.entries(r.sans_juge ?? {}).flatMap(([b, x]) => (x.rejoue ? [`- ${r.banc}/${b} : ${x.suite_ok && x.caches_ok !== false ? 'vert' : 'ROUGE'} au rejeu seul (sous charge : suite ${okRouge(x.rejoue.suite_ok)}, tests d'origine ${okRouge(x.rejoue.caches_ok)})`] : [])));
  return [`# Banc ${e.date} — ${cand} contre ${ref} — ${titreVerdict(v)}`, '', ...(e.environnement ? [...e.environnement, ''] : []), `Empreinte de v2 : ${e.empreinte}`, `Répétitions : ${e.repetitions ?? 1}`,
    ...(e.niveau === 'bruit' ? [`Niveau : bruit, ${ref} contre son jumeau sans juge IA (L738) : remesure de l'écart de temps de chaque banc ; ce verdict n'entre ni dans l'historique ni dans la garde`]
      : e.niveau ? [`Niveau : ${e.niveau}, sans juge IA (n'autorise pas la publication)`] : []),
    ...(e.depot ? [`Dépôt mesuré : ${e.depot}`] : []),
    ...(e.duree_s !== undefined ? [`Durée du passage : ${e.duree_s} s`] : []), ...(e.charge ?? []), '', // charge de la machine
    `| Banc | Temps ${ref} | Temps ${cand} | Tokens ${ref} | Tokens ${cand} | Préféré | Cachés ${ref} · ${cand} | Mutations ${ref} · ${cand} | Suite ${ref} · ${cand} | Attendu ${ref} · ${cand} | Taille déclarée ${ref} · ${cand} |`,
    '|---|---|---|---|---|---|---|---|---|---|---|', ...lignes, '', '| Critère | Valeur | Seuil | Résultat |', '|---|---|---|---|',
    ...v.criteres.map((c) => `| ${c.nom} | ${c.valeur} | ${c.seuil} | ${c.ok ? 'ok' : c.non_mesurable ? '**non mesurable** (charge)' : c.bloquant ? '**ROUGE**' : c.nom === 'bras qui ont livré le travail' ? '**non livré**' : [FUITES_SIGNALEES, ECART_DANS_LE_BRUIT].includes(c.nom) ? '**signalé**' : 'en dessous (indicatif)'} |`), '',
    ...(e.classement ?? []), ...lignesTailleDiff(res.map((r) => ({ libelle: r.banc, ref: r.mesures[ref], cand: r.mesures[cand] })), ref, cand), // classement des rouges ; taille du diff (L1090)
    ...(rejoues.length ? ['## Suites rejouées', '', 'Rouge pendant que les autres bancs tournaient, rejouée seule après eux : le rejeu compte (L734).', '', ...rejoues, ''] : []),
    ...(v.criteres.some((k) => k.non_mesurable && !k.ok) ? ['## Temps non mesurables (charge)', '', `La machine était chargée par d'autres travaux pendant le passage (${v.criteres.find((k) => k.non_mesurable)!.non_mesurable}) : un temps hors seuil n'y dit rien du candidat (L911). Il n'est pas compté rouge ; rejouer le passage au calme.`, '',
      ...v.criteres.filter((k) => k.non_mesurable && !k.ok).map((k) => `- ${k.nom} : ${k.valeur} (seuil ${k.seuil})`), ''] : []),
    ...(nonLivres.length ? ['## Bancs non mesurables', '', 'Un bras n\'a livré aucun fichier hors plan et doc : son temps ne compte pas, ni en victoire ni en défaite. Rejouer le passage.', '', ...nonLivres, ''] : []),
    ...(e.eclair ? ['## Contrôles éclair', '', ...e.eclair.map((l) => `- ${l}`), ''] : []),
    ...[['Bancs non jugés', nonJuges], ['Lectures à vérifier', lectures], ['Questions posées', questions]].flatMap(([t, l]) => (l.length ? [`## ${t}`, '', ...l, ''] : []))].join('\n');
}

export const ligneHistorique = (v: Verdict, e: { type?: 'sequence'; sequence?: string; run?: string; repetition?: number; repetitions?: number; date: string; empreinte: string; candidat: string; reference: string; modele_candidat: string; bancs: string[]; hebdo: boolean; frais: number; eclair_ok?: boolean;
  niveau?: string; malgre_charge?: boolean; charge_haute?: string; duree_s?: number; modeles_exacts?: Record<string, string[] | 'id non lu'>; solution?: string }) => // modele_candidat est l'alias de bras.yaml (garde) ; modeles_exacts, ce que les sessions ont dit
  JSON.stringify({ ...e, vert: v.vert, rouges: v.criteres.filter((c) => c.bloquant && !c.ok).map((c) => c.nom), ...(v.non_mesurable && { non_mesurable: v.non_mesurable }) });

const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Jour civil (AAAA-MM-JJ), heure (HHMM) et jour de semaine (0 = dimanche) à Paris. */
export function parisJour(d: Date): { jour: string; hhmm: string; sem: number } {
  const p = Object.fromEntries(PARIS.formatToParts(d).map((x) => [x.type, x.value]));
  return { jour: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}${p.minute}`, sem: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
/** Jour civil parisien du samedi de la semaine du banc : le samedi passé, ou aujourd'hui si on est samedi. */
function samediCourant(d: Date): string {
  const { jour, sem } = parisJour(d);
  const [y, m, j] = jour.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, j - ((sem + 1) % 7))).toISOString().slice(0, 10);
}

type Ligne = { type?: string; sequence?: string; run?: string; repetition?: number; repetitions?: number; date: string; empreinte: string; vert: boolean; hebdo: boolean; frais: number; bancs?: string[]; candidat?: string; reference?: string; modele_candidat?: string; eclair_ok?: boolean;
  niveau?: string; rouges?: string[]; non_mesurable?: string[]; solution?: string; sautes?: string[] }; // solution : sha de la solution de référence d'une séquence (L1089)

/** Au moins une séquence ; pour chaque id, de la première ligne de son dernier run à la fin, toutes les lignes passent `ok` et le run compte exactement `repetitions` lignes (répétition 1..N). */
function seqOk(seqs: Ligne[], ok: (s: Ligne) => boolean): boolean {
  const ids = [...new Set(seqs.map((x) => x.sequence ?? ''))];
  return ids.length > 0 && ids.every((id) => {
    const l = seqs.filter((x) => (x.sequence ?? '') === id);
    const run = l.at(-1)!.run, n = l.at(-1)!.repetitions, d = l.filter((x) => x.run === run); // exactement N lignes, répétitions 1..N : une répétition tuée n'écrit rien
    return run !== undefined && l.slice(l.findIndex((x) => x.run === run)).every(ok) && Number.isInteger(n) && n! >= 1 && d.length === n && d.every((x) => x.repetitions === n && x.repetition! >= 1 && x.repetition! <= n) && new Set(d.map((x) => x.repetition)).size === n;
  });
}

/** Les bancs du court et du mécanique. Le banc 7 remplace le banc 6, dont la demande « rajouter au plan » se lit
 * littéralement comme du plan seul et rend le passage non mesurable ; le banc 6 reste dans l'hebdo. */
export const BANCS_COURT = ['1', '3', '7'];
export const LIBELLE_COURT = `${BANCS_COURT.slice(0, -1).join(', ')} et ${BANCS_COURT.at(-1)}`;
/** Ces listes de bancs ont tous les numéros du court ; une liste absente ou illisible (pas un tableau, pas des chaînes) n'en donne aucun. */
const couvre = (...ls: unknown[]) => BANCS_COURT.every((n) => ls.filter(Array.isArray).flat().some((b) => typeof b === 'string' && banBase(b).split('-')[0] === n));
const couvreCourt = (x: Ligne) => couvre(x.bancs); // le court joué en entier : seul lui publie, ou lève l'alerte d'un court rouge
/** Un passage du banc complet : ligne de séquence, ou banc avec juges (ni micro, ni mécanique, ni éclair) qui VISAIT 1, 3 et 7 : ses bancs joués, plus ceux que l'arrêt sur relecture aveugle perdue a sautés (`sautes`, L1184, revue du 16-12) ; un court arrêté avant son dernier banc est un rouge du court. */
const duComplet = (x: Ligne) => x.type === 'sequence' || (!x.niveau && x.eclair_ok === undefined && couvre(x.bancs, x.sautes));
/** Mise en service de la garde proportionnée, heure de Paris (décision du propriétaire). Les rouges d'avant ont déjà
 * été arbitrés (2.0.3 à 2.0.8 publiées sur dossier) : la règle 1 ne les compte pas. Une constante, pas un réglage. */
export const GARDE_DEPUIS = '2026-11-15T00:00:00+01:00';
/** Ce que la garde exige : candidat et référence ; `sequences` : les séquences de la racine, toutes jouées par le banc complet de l'empreinte ; `solutions` (L1089) : la solution de référence courante de chacune, celle contre laquelle ses témoins doivent avoir été jugés. */
export type Publie = { candidat: string; reference: string; sequences?: string[]; solutions?: Solutions };

/**
 * Banc complet (C-1 pour chacun) : le DERNIER passage court de l'empreinte couvrant 1, 3 et 7 est vert, mesure un vrai candidat avec le modèle
 * du bras.yaml courant, et aucun passage court rouge de cette empreinte (éclair compris) ne le suit ; pour CHAQUE id de séquence de l'empreinte
 * (R30), toutes les lignes de son dernier run (répétitions) et toutes celles qui suivent sont vertes et réelles, même candidat et modèle.
 * Lu aussi par `resteAJouer`, pour que la reprise du banc complet n'admette que ce que la garde admet.
 */
function completDeLEmpreinte(h: Ligne[], empreinte: string, reel: (m: Ligne | undefined) => m is Ligne) {
  const miennes = h.filter((x) => x.empreinte === empreinte);
  const courts = miennes.filter((x) => x.type !== 'sequence' && !x.niveau); // un banc micro ou mécanique ne compte pas ici
  const i = courts.map(couvreCourt).lastIndexOf(true);
  const m = courts[i], seqs = miennes.filter((x) => x.type === 'sequence');
  return { courtOk: reel(m) && !courts.slice(i).some((x) => !x.vert || x.eclair_ok === false), m, seqs };
}

/**
 * Garde de publication en quatre règles (docs/v2/banc.md, « Garde en quatre règles », section « Garde proportionnée »). Seule fonction qui les porte :
 * (1) une alerte naît de chaque passage rouge du banc complet, cadence-run contre A : le banc court, ou une séquence identifiée par son id ;
 *     seulement à partir de GARDE_DEPUIS (les rouges d'avant sont déjà arbitrés) ;
 * (2) elle tombe lorsque CE banc (le court, ou CETTE séquence) est rejoué vert après elle (ordre de l'historique), sur la version corrigée ou une
 *     suivante ; levée, elle le reste pour toutes les empreintes suivantes (sinon chaque publication après un rouge redemanderait le complet) ;
 * (3) une alerte d'une autre empreinte ne bloque pas la publication (attendre le rejeu d'un rouge coûte des heures) ; elle reste affichée (⚠ de statut,
 *     de verifier-publication, de cadence release et du tour) jusqu'au rejeu vert de la règle 2, au plus tard au banc complet de la prochaine publication ;
 * (4) seul le banc complet vert de l'empreinte publie, le court avec juges et CHAQUE séquence de `publie.sequences` (celles de la racine) ;
 *     le banc mécanique ne suffit pas. Le banc complet, coûteux en quota, ne tourne que là, une fois par version de v2 ; le reste du temps,
 *     le banc ciblé (`bench cible`) ne joue que les séquences que touche le diff de v2/.
 */
function gardeEnQuatreRegles(h: Ligne[], empreinte: string, reel: (m: Ligne | undefined) => m is Ligne, publie?: Publie, leve = reel) {
  const { courtOk, m, seqs } = completDeLEmpreinte(h, empreinte, reel);
  // Toutes les séquences attendues (celles de la racine) ont un run sur l'empreinte : un `bench complet --sequences X` ne publie pas seul.
  const completOk = courtOk
    && (publie?.sequences ?? []).every((id) => seqs.some((s) => (s.sequence ?? '') === id))
    && seqOk(seqs, (s) => reel(s) && s.vert && s.candidat === m.candidat && s.modele_candidat === m.modele_candidat);
  // (1) chaque rouge du banc complet ; (2) rejoué : un court vert et réel écrit après lui, ou un run complet et vert de la MÊME séquence écrit après
  // lui, sur n'importe quelle empreinte ; un vert d'avant le rouge ne compte pas, ni un court et une séquence X verts pour une séquence Y.
  const rouges = h.filter((x) => duComplet(x) && !x.vert && Date.parse(x.date) >= Date.parse(GARDE_DEPUIS) && (!publie || (x.candidat === publie.candidat && x.reference === publie.reference)));
  const rejoue = (rg: Ligne): boolean => {
    const apres = h.slice(h.indexOf(rg) + 1).filter(duComplet);
    return rg.type === 'sequence'
      ? seqOk(apres.filter((y) => y.type === 'sequence' && (y.sequence ?? '') === (rg.sequence ?? '')), (s) => leve(s) && s.vert)
      : apres.some((y) => y.type !== 'sequence' && couvreCourt(y) && leve(y) && y.vert); // leve (L1089) : sans regarder la solution de référence
  };
  const enAttente = rouges.filter((rg) => !rejoue(rg));
  // (3) et (4) : l'alerte ne compte pas dans la publication ; seul le banc complet de l'empreinte publie
  return { enAttente, publication_ok: empreinte !== 'inconnue' && completOk };
}

/** Ce qu'une alerte demande de rejouer : « court », ou « sequence <id> ». */
const quoi = (x: Ligne) => (x.type === 'sequence' ? `séquence ${x.sequence ?? '?'}` : 'banc court');

/**
 * Garde de publication. `modeles` : nom du bras -> modèle, lus dans le bras.yaml courant (le modèle n'est pas dans l'empreinte). `publie` :
 * candidat et référence exigés (la CLI passe PUBLIE) ; sans lui, tout candidat distinct de sa référence.
 * La garde est proportionnée, selon `gardeEnQuatreRegles` : un banc complet avant chaque publication coûtait des heures.
 * `alerte` (signalée par `statut`, `verifier-publication`, `cadence release` et le tour) nomme le dernier rouge en attente et les autres ;
 * `a_rejouer` dit quoi rejouer (sur la version corrigée) : le banc ciblé ou le banc complet de la prochaine publication le font. L'alerte
 * ne bloque pas la publication. `publie.sequences` : les
 * séquences de la racine, que le banc complet de l'empreinte doit toutes avoir jouées pour publier.
 */
export function statut(historique: string[], maintenant: Date, empreinte: string, modeles: Record<string, string> = {}, publie?: Publie) {
  const { lues, h } = lireHistorique(historique);
  const sam = samediCourant(maintenant);
  const depuisSamedi = h.filter((x) => parisJour(new Date(x.date)).jour >= sam);
  const dernier = lues.at(-1);
  const reel = passageReel(modeles, publie);
  const { enAttente, publication_ok } = gardeEnQuatreRegles(h, empreinte, reel, publie, passageReel(modeles, sansSolutions(publie)));
  const rouge = enAttente.at(-1);
  const autres = [...new Set(enAttente.slice(0, -1).map(quoi))].filter((q) => !rouge || q !== quoi(rouge));
  const alerte = rouge ? `banc complet rouge le ${parisJour(new Date(rouge.date)).jour} sur l'empreinte ${rouge.empreinte} (${quoi(rouge)}${rouge.rouges?.length ? ` : ${rouge.rouges.join(', ')}` : ''})${autres.length ? ` ; aussi rouge depuis : ${autres.join(', ')}` : ''}` : undefined;
  const dernierComplet = h.filter((x) => duComplet(x) && (!publie || (x.candidat === publie.candidat && x.reference === publie.reference))).at(-1);
  return {
    dernier: dernier ? `${dernier.date} ${dernier.type === 'sequence' ? 'séquence ' : ''}${dernier.niveau ? `${dernier.niveau} ` : ''}${dernier.non_mesurable?.length ? 'non mesurable' : dernier.vert ? 'vert' : 'rouge'} (${dernier.empreinte})` : undefined,
    alerte,
    /** Bancs à rejouer verts, après le rouge (version corrigée ou suivante), pour lever l'alerte : `court`, ou `sequence <id>`, dans l'ordre des rouges. */
    a_rejouer: [...new Set(enAttente.map((x) => (x.type === 'sequence' ? `sequence ${x.sequence ?? ''}` : 'court')))],
    /** Jours depuis le dernier banc complet (ou séquence du banc ciblé), null sans passage ; pas d'alerte d'ancienneté : il ne tourne qu'avant publication. */
    jours_depuis_complet: dernierComplet ? Math.floor((maintenant.getTime() - Date.parse(dernierComplet.date)) / 86_400_000) : null,
    publication_ok,
    frais_semaine: somme(depuisSamedi.map((x) => x.frais ?? 0)),
  };
}

/** Les lignes lisibles de l'historique (une ligne illisible ou sans date valide est sautée, jamais levée), et `h`, sans les passages non mesurables
 * (ni verts ni rouges pour la garde). */
function lireHistorique(historique: string[]): { lues: Ligne[]; h: Ligne[] } {
  const lues = historique.flatMap((l) => {
    try { const x = JSON.parse(l) as Ligne; return typeof x?.date === 'string' && !Number.isNaN(Date.parse(x.date)) ? [x] : []; } catch { return []; }
  });
  return { lues, h: lues.filter((x) => !x.non_mesurable?.length) };
}

/** Un vrai passage pour la garde : référence distincte du candidat, modèle du candidat égal à celui du bras.yaml courant, bras publiés. */
const passageReel = (modeles: Record<string, string>, publie?: Publie) => (m: Ligne | undefined): m is Ligne => m !== undefined && typeof m.reference === 'string' && m.candidat !== m.reference
  && typeof m.modele_candidat === 'string' && modeles[m.candidat ?? ''] === m.modele_candidat
  && (!publie || (m.candidat === publie.candidat && m.reference === publie.reference)) && memeSolution(publie?.solutions, m); // L1089 : même solution de référence

/**
 * Ce que le banc complet de `empreinte` doit encore jouer pour que la garde publie (règle 4, même lecture que `gardeEnQuatreRegles`) :
 * le court s'il n'y est pas vert, et chaque séquence de `ids` sans run vert sur l'empreinte (rouge, sautée, jamais jouée). Après un correctif
 * qui ne change pas l'empreinte (machine, réseau, séquence de la racine, bras.yaml…), seule cette partie se rejoue ; un correctif de v2 change
 * l'empreinte, et tout est à jouer.
 */
export function resteAJouer(historique: string[], empreinte: string, modeles: Record<string, string>, ids: string[], solutions?: Publie['solutions']) { // solutions : L1089
  const reel = passageReel(modeles, { ...PUBLIE, solutions }), { courtOk, seqs } = completDeLEmpreinte(lireHistorique(historique).h, empreinte, reel);
  const verte = (id: string) => seqOk(seqs.filter((s) => (s.sequence ?? '') === id), (s) => reel(s) && s.vert);
  return { court: !courtOk, sequences: ids.filter((id) => !verte(id)) };
}
