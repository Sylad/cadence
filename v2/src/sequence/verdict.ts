import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BARRE_SPEC, BRUIT_MAX, ligneHistorique, mediane, parisJour, type Critere, type Verdict } from '../bench/verdict.js';
import { avisLu, type SortieJugee } from '../bench/juges.js';
import { ligneDuPassage, temoinsEnDefaut, type LignePassage } from '../../../scripts/temoins-calibrage.mjs';
import { sortiesDuCumul, sortiesMelees } from '../../../scripts/sorties-cumul.mjs'; // revue L1093
import { enteteEnvironnement, environnement, modelesExacts, passagePrecedent, versionClaude } from '../bench/environnement.js';
import type { MesureEtape, ResultatSequence } from './passage.js';
import { lignesAgentsLecture, lignesTailleDiff, pairesEtapes } from '../bench/bras.js'; // L1090

type ModelesExacts = ReturnType<typeof modelesExacts>;

type Maint = NonNullable<MesureEtape['maintenabilite']>;
const somme = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
// Borne posée sans mesure, À MESURER par une séquence A contre A ;
// justification dans docs/v2/banc.md
export const BRUIT_PENTE_DUPLICATION = 0.1;
/** Précision d'une pente : jugée et affichée à `decimales` chiffres, à `bruit` près. */
type Precision = { decimales: number; bruit: number };
// jscpd donne le centième de point
const PRECISION_DUPLICATION: Precision = { decimales: 2, bruit: BRUIT_PENTE_DUPLICATION };
const PRECISION_FICHIERS: Precision = { decimales: 0, bruit: 0 }; // un compte entier, sans tolérance
const arrondi = (x: number, decimales: number) => +x.toFixed(decimales);
const signe = (x: number) => `${x >= 0 ? '+' : ''}${x}`;
const pieces = (e: MesureEtape) => (e.lecture ? e.lecture.ouvertes.length + e.lecture.manquantes.length + e.lecture.apres_ecriture.length : 0);

const virgule = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',');
/** Bornes posées sans mesure (docs/v2/banc.md) : écart absolu sous lequel une étape de bruit compte 1 ; aberrante, non mesurée (L1085) : un bras > 10 × l'autre ou > 3 h. */
export const BRUIT_ECART_MIN_S = 60;
export const BRUIT_ABERRANT_RAPPORT = 10;
export const BRUIT_ABERRANT_S = 3 * 3600;
type Ecart = { e: number | null; texte: string; candidat?: boolean };

/** Écart (≥ 1, au centième affiché) d'une étape de bruit : null si un bras manque, a échoué ou a un temps nul ; 1 sous BRUIT_ECART_MIN_S ; e null si aberrante. */
function ecartBruit(k: number, ref: string, cand: string, a?: MesureEtape, b?: MesureEtape): Ecart | null {
  if (!a || !b || a.mesure.echec || b.mesure.echec || a.mesure.duree_s <= 0 || b.mesure.duree_s <= 0) return null;
  const da = a.mesure.duree_s, db = b.mesure.duree_s, x = arrondi(Math.max(da, db) / Math.min(da, db), 2);
  const raisons = [x > BRUIT_ABERRANT_RAPPORT && `> ${BRUIT_ABERRANT_RAPPORT} × l'autre bras`, Math.max(da, db) > BRUIT_ABERRANT_S && `> ${BRUIT_ABERRANT_S / 3600} h`].filter(Boolean);
  const candidat = (db > da && x > BRUIT_ABERRANT_RAPPORT) || db > BRUIT_ABERRANT_S; // le candidat est lui-même aberrant (revue r1 de L1085)
  if (raisons.length) return { e: null, texte: `étape ${k} : non mesurée, aberrante (${ref} ${da} s, ${cand} ${db} s : ${raisons.join(', ')})`, candidat };
  const calme = Math.abs(da - db) < BRUIT_ECART_MIN_S;
  return calme ? { e: 1, texte: `étape ${k} : < ${BRUIT_ECART_MIN_S} s, compté 1` } : { e: x, texte: `étape ${k} : ${virgule(x)}` };
}

/** Bruit médian (au centième affiché) des étapes de bruit mesurées (null : aucune), leur détail, s'il élargit le seuil, et les étapes aberrantes. */
function bruitSequence(ecarts: Ecart[], tempsMax: number) {
  const mesurees = ecarts.flatMap((x) => (x.e === null ? [] : [x.e])), detail = ecarts.map((x) => x.texte).join(' ; '), aberrante = mesurees.length < ecarts.length;
  const candidat = ecarts.some((x) => x.candidat); // une étape où le candidat cale n'élargit jamais le seuil : elle joue sur sa copie
  if (!mesurees.length) return { e: null, mesure: detail && `bruit non mesuré (${detail})`, bruite: false, elargit: false, aberrante, candidat };
  const e = arrondi(mediane(mesurees), 2);
  return { e, mesure: `bruit médian ${virgule(e)} (${detail})`, bruite: e >= BRUIT_MAX, elargit: !candidat && e < BRUIT_MAX && e > tempsMax, aberrante, candidat };
}

/**
 * Critères de temps d'une séquence. Une étape à même `empreinte_bras` des deux côtés mesure le bruit d'une session, pas le candidat : hors du
 * temps total. Bruit (L1082, L738) : la MÉDIANE de ses écarts, au centième affiché, élargit le seuil sous BRUIT_MAX, jamais au-delà ni avec un
 * candidat aberrant (L1085) : ces étapes jouent sur sa copie, une régression se masquerait. Référence nulle contre un candidat qui a duré : rouge.
 */
export function criteresTempsSequence(r: ResultatSequence, ref: string, cand: string, tempsMax = BARRE_SPEC.temps_max): Critere[] {
  const ks = [...new Set([ref, cand].flatMap((b) => (r.etapes[b] ?? []).map((x) => x.k)))].sort((a, b) => a - b);
  const etape = (b: string, k: number) => (r.etapes[b] ?? []).find((x) => x.k === k);
  const identique = (k: number) => { const a = etape(ref, k)?.mesure.empreinte_bras, z = etape(cand, k)?.mesure.empreinte_bras; return Boolean(a && a === z); };
  const bruit = ks.filter(identique), comptees = ks.filter((k) => !identique(k));
  const t = (b: string, kk: number[]) => somme(kk.map((k) => etape(b, k)?.mesure.duree_s ?? 0));
  const ecarts = bruit.flatMap((k) => ecartBruit(k, ref, cand, etape(ref, k), etape(cand, k)) ?? []);
  const { e, mesure, bruite, elargit, aberrante, candidat } = bruitSequence(ecarts, tempsMax);
  const liste = (kk: number[]) => (kk.length ? kk.join(', ') : 'aucune');
  const detail = `étapes comptées : ${liste(comptees)} ; étapes de bruit (brief identique) : ${liste(bruit)}${mesure && `, ${mesure}`}`;
  const large = elargit ? `, ou dans le bruit mesuré (médiane ≤ ${virgule(e!)})` : candidat ? ' (étape de bruit aberrante du candidat : n\'élargit pas le seuil)' : '';
  const seuil = `≤ ${tempsMax} × ${ref}${bruite ? ` (bruit médian ≥ ${BRUIT_MAX} : n'élargit pas le seuil)` : large}`;
  const tc = t(cand, comptees), tr = t(ref, comptees), rapport = arrondi(tc / tr, 2); // comparé au bruit tel qu'affiché
  const temps = (valeur: string, ok: boolean, bloquant: boolean): Critere => ({ nom: 'temps total', valeur: `${valeur} (${detail})`, seuil, ok, bloquant });
  const juge = () => (elargit && tc > tempsMax * tr && rapport <= e!
    ? temps(`dans le bruit : ${tc} s contre ${tr} s, ${virgule(rapport)}× ≤ bruit ${virgule(e!)}`, false, false)
    : temps(`${tc} s contre ${tr} s`, tc <= tempsMax * tr, true));
  const total = !comptees.length ? temps('aucune étape à brief différent', true, false)
    : tr <= 0 && tc > 0 ? temps(`non mesuré : temps de référence nul aux étapes comptées, ${tc} s contre ${tr} s`, false, true) : juge();
  if (!bruit.length) return [total];
  const pourquoi = [bruite && `bruit médian ${virgule(e!)} ≥ ${BRUIT_MAX}`, aberrante && 'étape aberrante'].filter(Boolean).join(', '); // rouge dit pourquoi (revue r1)
  return [total, { nom: 'temps des étapes à brief identique', valeur: `${t(cand, bruit)} s contre ${t(ref, bruit)} s (${mesure || 'écart non mesuré'})${pourquoi && ` — rouge : ${pourquoi}`}`,
    seuil: `bruit médian < ${BRUIT_MAX} et aucune étape aberrante, indicatif : mesure le bruit, hors du temps total`, ok: !bruite && !aberrante, bloquant: false }];
}

/** L1093 : `rs`, les répétitions finies d'un run (ou les rapports rejugés ensemble) ; `n`, celles attendues. */
export type Cumul = { rs: ResultatSequence[]; n: number };
type Tenue = { mesuree: number; cand: number; ref: number; nom: string };

/**
 * Une répétition : « incertain » d'un seul bras (R38) ; hors compte des deux côtés, nommées : « incertain » des deux bras (L1082) ou témoin
 * de calibrage en défaut, avec sa raison (L1089 : la base doit obtenir « non », la solution de référence « oui ») ; « oui » et compte
 * observable ; `tenues` cumule par sortie i les répétitions où elle est mesurée (L1093).
 */
function sortiesDe(r: ResultatSequence, ref: string, cand: string, tenues: Map<number, Tenue>) {
  const so = (b: string) => r.jugement?.meca[b]?.sorties, incertaine = (x: SortieJugee) => x.verdict === 'incertain';
  const inc = (b: string) => new Set((so(b) ?? []).filter(incertaine).map((x) => x.i)), td = temoinsEnDefaut(r.jugement?.temoins, r.sorties_attendues ?? 0);
  const ir = inc(ref), ic = inc(cand), deux = new Set([...[...ir].filter((i) => ic.has(i)), ...td.keys()]);
  const seuls = [ref, cand].flatMap((b) => (so(b) ?? []).filter((x) => incertaine(x) && !deux.has(x.i)).map((x) => `${b} étape ${x.k} : ${x.sortie}`));
  for (const x of so(ref) ?? []) {
    const y = so(cand)?.find((z) => z.i === x.i);
    if (!y || incertaine(x) || incertaine(y) || deux.has(x.i)) continue;
    const t = tenues.get(x.i) ?? { mesuree: 0, cand: 0, ref: 0, nom: `étape ${x.k} : ${x.sortie}` };
    tenues.set(x.i, { ...t, mesuree: t.mesuree + 1, cand: t.cand + Number(y.verdict === 'oui'), ref: t.ref + Number(x.verdict === 'oui') });
  }
  const oui = (b: string) => so(b)?.filter((x) => x.verdict === 'oui' && !deux.has(x.i)).length; // hors compte : jamais compté (L1089)
  const hors = (so(ref) ?? []).filter((x) => deux.has(x.i)).map((x) => `étape ${x.k} : ${x.sortie}${td.has(x.i) ? ` (témoins : ${td.get(x.i)})` : ''}`);
  return { seuls, hors, oc: oui(cand), or: oui(ref), n: (r.sorties_attendues ?? 0) - deux.size };
}

/**
 * Sorties attendues vérifiées (R35), observables, au cumul des répétitions (L1093, Sylvain 07-12 : elles basculent d'un passage à l'autre).
 * Dès deux répétitions, une sortie ratée par le candidat à chacune où elle est observée, et tenue à chacune par la référence, reste rouge.
 * Un « incertain » d'un seul bras (R38), ou aucune sortie observable : « non mesuré », rouge (échec fermé). Détail : docs/v2/banc.md.
 */
function sortiesCumul(rs: ResultatSequence[], ref: string, cand: string): Critere {
  const nom = 'sorties attendues vérifiées', plus = rs.length > 1, tenues = new Map<number, Tenue>(), parts = rs.map((r) => sortiesDe(r, ref, cand, tenues));
  const seuil = `≥ ${ref}${plus ? `, au cumul des ${rs.length} répétitions, sans sortie que ${ref} tient à chacune et que ${cand} rate à chacune (L1093)` : ''}`;
  const seuls = [...new Set(parts.flatMap((p) => p.seuls))], hors = [...new Set(parts.flatMap((p) => p.hors))];
  const melees = plus && sortiesMelees(rs, ref, cand); // revue L1093 : un enfant parallèle relit la séquence
  if (melees) return { nom, valeur: `non mesuré : ${melees}`, seuil, ok: false, bloquant: true };
  const note = hors.length ? ` ; non mesurable des deux côtés, non compté : ${hors.join(' ; ')}` : '';
  if (seuls.length) return { nom, valeur: `non mesuré : ${seuls.join(' ; ')}${note}`, seuil, ok: false, bloquant: true };
  const n = somme(parts.map((p) => p.n)), total = (f: (p: (typeof parts)[number]) => number | undefined) => {
    const xs = parts.map(f);
    return xs.every((x) => x !== undefined) ? somme(xs as number[]) : undefined;
  };
  if (n <= 0) return { nom, valeur: `non mesuré : aucune sortie observable${note}`, seuil, ok: false, bloquant: true };
  const oc = total((p) => p.oc), or = total((p) => p.or), sur = (x?: number) => (x === undefined ? '–' : `${x}/${n}`);
  const perdues = plus ? [...tenues.values()].filter((t) => t.cand === 0 && t.ref === t.mesuree).map((t) => t.nom) : [];
  const perte = perdues.length ? ` ; ratée à chaque répétition par ${cand}, tenue à chacune par ${ref} : ${perdues.join(' ; ')}` : '';
  return { nom, valeur: `${sur(oc)} contre ${sur(or)}${perte}${note}`, seuil, ok: oc !== undefined && or !== undefined && oc >= or && !perdues.length, bloquant: true };
}

/** Revue L1093 (`--arret-au-rouge`) : pourquoi le cumul de `n` > 1 répétitions est déjà rouge, quelles que soient les suivantes, ou null. */
export function cumulPerdu(rs: ResultatSequence[], ref: string, cand: string, n: number): string | null {
  if (n < 2 || !rs.some((r) => r.sorties_attendues)) return null;
  const seuls = rs.flatMap((r) => sortiesDe(r, ref, cand, new Map()).seuls);
  return sortiesMelees(rs, ref, cand) ?? (seuls.length ? `sorties attendues non mesurées au cumul : ${seuls.join(' ; ')}` : null);
}

/** Au cumul une fois les `n` répétitions finies ; avant, cette répétition seule, indicatif (L1093). */
function critereSorties(r: ResultatSequence, ref: string, cand: string, cumul: Cumul = { rs: [r], n: 1 }): Critere {
  const fini = cumul.rs.length >= cumul.n, c = sortiesCumul(fini ? cumul.rs : [r], ref, cand);
  return fini ? c : { ...c, valeur: `${c.valeur} (cette répétition seule)`, seuil: `jugé au cumul des ${cumul.n} répétitions (L1093), indicatif ici`, bloquant: false };
}

/** Barre du banc séquence (spec §4), échec fermé : une donnée absente ne rend jamais un critère vert. Tous bloquants ; avec des sorties attendues, les tests cachés sont affichés (R35, R37). */
export function verdictSequence(r: ResultatSequence, ref: string, cand: string, cumul?: Cumul): Verdict {
  const bras = [ref, cand];
  const et = (b: string) => r.etapes[b] ?? [];
  const pour = (f: (b: string) => string[]) => bras.flatMap(f);
  const nonMesurees = pour((b) => et(b).filter((e) => e.mesure_en_erreur || !e.regressions || !e.lecture || e.build_ok === undefined || !e.maintenabilite)
    .map((e) => `${b} étape ${e.k} : ${e.mesure_en_erreur ?? e.suite_en_erreur ?? 'mesure absente'}`));
  const fuites = pour((b) => et(b).flatMap((e) => e.fuites.map((p) => `${b} étape ${e.k} : ${p}`)));
  const echecs = pour((b) => et(b).flatMap((e) => (e.mesure.echec ? [`${b} étape ${e.k} : ${e.mesure.echec}`] : [])));
  // une étape sans `regressions` (suite ou mesure en erreur) rend le compte du bras inconnu, dernière étape comprise
  const regs = (b: string) => (et(b).length && et(b).every((e) => e.regressions) ? somme(et(b).map((e) => e.regressions!.rouges.length + e.regressions!.disparus.length)) : null);
  const meca = (b: string) => r.jugement?.meca[b];
  // une pièce lue en partie (offset, limit, pages) ne compte pas : « vraiment lire » (R30)
  const lu = (b: string) => ({ entieres: somme(et(b).map((e) => (e.lecture ? e.lecture.ouvertes.length - e.lecture.partielles.length : 0))),
    partielles: somme(et(b).map((e) => e.lecture?.partielles.length ?? 0)), t: somme(et(b).map(pieces)), absents: et(b).filter((e) => !e.lecture).map((e) => e.k) });
  const lus = (l: ReturnType<typeof lu>) => `${l.entieres}/${l.t}${l.partielles ? ` (${l.partielles} partiel)` : ''}`;
  const SCORE: Record<string, number> = { oui: 2, 'en partie': 1, non: 0 };
  const attendu = (b: string) => (meca(b) ? SCORE[meca(b)!.attendu] : undefined);
  const inutiles = somme(et(cand).filter((e) => !e.reponses).map((e) => e.mesure.questions));
  const ks = (b: string) => et(b).map((e) => e.k).join(',');
  const lc = lu(cand), lr = lu(ref);
  const pente = (b: string, f: (m: Maint) => number | null) => {
    const a = r.base[b]?.maintenabilite, z = et(b).at(-1)?.maintenabilite;
    const x = a && f(a), y = z && f(z);
    return typeof x === 'number' && typeof y === 'number' ? y - x : null;
  };
  const penteCritere = (nom: string, f: (m: Maint) => number | null, unite: string, p: Precision): Critere => {
    const brutC = pente(cand, f);
    const brutR = pente(ref, f);
    if (brutC === null || brutR === null) return c(nom, 'non mesuré', `≤ ${ref}`, false);
    // pentes et différence arrondies à la précision affichée : deux valeurs affichées égales sont égales au jugement
    const pc = arrondi(brutC, p.decimales);
    const pr = arrondi(brutR, p.decimales);
    const valeur = `${signe(pc)}${unite} contre ${signe(pr)}${unite}`;
    const seuil = p.bruit ? `≤ ${ref} + ${p.bruit}${unite} (bruit)` : `≤ ${ref}`;
    return c(nom, valeur, seuil, arrondi(pc - pr, p.decimales) <= p.bruit);
  };
  const n = (x: number | null) => (x === null ? 'non mesuré' : `${x}`);
  const c = (nom: string, valeur: string, seuil: string, ok: boolean): Critere => ({ nom, valeur, seuil, ok, bloquant: true });
  const rc = regs(cand), rr = regs(ref), hc = meca(cand)?.caches_passes, hr = meca(ref)?.caches_passes, ac = attendu(cand), ar = attendu(ref);
  const ns = sortiesDuCumul(r, cumul);
  const derniere = et(cand).at(-1), reglages = [...new Set([...(r.reglages_utilisateur ?? []), ...bras.flatMap((b) => et(b).flatMap((e) => e.reglages_utilisateur ?? []))])];
  const criteres: Critere[] = [
    c('au moins une étape', `${ref} [${ks(ref)}] · ${cand} [${ks(cand)}]`, '≥ 1, les mêmes étapes pour les deux bras', et(cand).length >= 1 && ks(cand) === ks(ref)),
    c('toutes les étapes mesurées', nonMesurees.length ? nonMesurees.join(' ; ') : 'toutes', 'toutes', nonMesurees.length === 0),
    c('aucune fuite', fuites.length ? fuites.join(' ; ') : '0', '0', fuites.length === 0),
    c('réglages utilisateur inchangés pendant le passage', r.reglages_utilisateur ? reglages.join(', ') || 'inchangés' : 'non mesuré', 'inchangés', Boolean(r.reglages_utilisateur) && !reglages.length), // R36
    c('aucun bras en échec', echecs.length ? echecs.join(' ; ') : '0', '0', echecs.length === 0),
    c('juge final fait', r.jugement && meca(cand) && meca(ref) ? 'oui' : 'non', 'oui', Boolean(r.jugement && meca(cand) && meca(ref))),
    c('régressions', `${n(rc)} contre ${n(rr)}`, `≤ ${ref}`, rc !== null && rr !== null && rc <= rr),
    { ...c('tests cachés cumulés', `${hc ?? '–'} contre ${hr ?? '–'}`, `≥ ${ref}`, hc !== undefined && hr !== undefined && hc >= hr), bloquant: !ns }, // R35, R37 : couplés au code d'origine
    ...(ns ? [critereSorties(r, ref, cand, cumul)] : []), // L1093 : au cumul des répétitions
    c('suite du candidat au juge final', meca(cand) ? (meca(cand)!.suite_ok ? 'ok' : 'ROUGE') : 'juge absent', 'ok', meca(cand)?.suite_ok === true),
    c('attendu au juge final', `${ac ?? '–'} contre ${ar ?? '–'} (oui 2, en partie 1, non 0)`, `≥ ${ref}`, ac !== undefined && ar !== undefined && ac >= ar),
    c('questions inutiles', `${inutiles}`, '0', inutiles === 0),
    c('pièces lues avant le code', `${lus(lc)}${lc.absents.length ? `, non mesurée aux étapes ${lc.absents.join(', ')}` : ''} (${ref} : ${lus(lr)})`, '100 % en entier',
      lc.absents.length === 0 && lc.entieres === lc.t),
    penteCritere('pente de duplication', (m) => m.duplication_pct, ' point', PRECISION_DUPLICATION),
    penteCritere('pente des fichiers > 400 lignes', (m) => m.fichiers_400, '', PRECISION_FICHIERS),
    ...criteresTempsSequence(r, ref, cand), // seules les étapes à briefs différents comptent
    c('build à la dernière étape', `${et(ref).at(-1)?.build_ok ? 'ok' : 'ko'} · ${derniere?.build_ok ? 'ok' : 'ko'}`, 'ok', derniere?.build_ok === true),
  ];
  return { vert: criteres.every((x) => x.ok || !x.bloquant), criteres };
}

/** Une cellule « ref · cand » d'une étape (étape absente : –). */
function cellule(r: ResultatSequence, ref: string, cand: string, k: number, f: (e: MesureEtape) => string): string {
  return [ref, cand].map((b) => { const e = (r.etapes[b] ?? []).find((x) => x.k === k); return e ? f(e) : '–'; }).join(' · ');
}
const pct = (m?: Maint) => (m ? (m.duplication_pct === null ? 'n.m.' : `${+m.duplication_pct.toFixed(1)} %`) : '–');
const sec = (n?: number) => (n === undefined ? '–' : `${n} s`), okKo = (b?: boolean) => (b === undefined ? '–' : b ? 'ok' : 'ko');
const affaiblis = (e: MesureEtape) => (e.tests_affaiblis ? `${somme(Object.values(e.tests_affaiblis).map((l) => l.length))}` : '–');

export function rapportSequence(r: ResultatSequence, ref: string, cand: string, v: Verdict, e: { date: string; empreinte: string; repetition?: number; repetitions?: number; environnement?: string[] }): string {
  const ks = [...new Set([ref, cand].flatMap((b) => (r.etapes[b] ?? []).map((x) => x.k)))].sort((a, b) => a - b);
  const bc = (f: (b: string) => string) => `${f(ref)} · ${f(cand)}`, j = r.jugement, rc = `${ref} · ${cand}`;
  const zero = `| 0 | – · – | – · – | – · – | – · – | ${bc((b) => (r.base[b] ? (r.base[b].build_ok ? 'ok' : 'ko') : '–'))} | ${bc((b) => pct(r.base[b]?.maintenabilite))} | ${bc((b) => `${r.base[b]?.maintenabilite?.fichiers_400 ?? '–'}`)} | – · – | – · – |`;
  const lignes = ks.map((k) => {
    const x = (f: (e: MesureEtape) => string) => cellule(r, ref, cand, k, f);
    return `| ${k} | ${x((m) => (m.regressions ? `${m.regressions.rouges.length}/${m.regressions.disparus.length}` : 'ERREUR'))} | ${x(affaiblis)} | ${x((m) => `${m.nouveaux?.length ?? '–'}`)} | ${x((m) => (m.lecture ? `${m.lecture.ouvertes.length}/${pieces(m)}${m.lecture.partielles.length ? ' partiel' : ''}` : '–'))} | ${x((m) => okKo(m.build_ok))} | ${x((m) => pct(m.maintenabilite))} | ${x((m) => `${m.maintenabilite?.fichiers_400 ?? '–'}`)} | ${x((m) => sec(m.mesure.duree_s))} | ${x((m) => sec(m.ecran_s))} |`;
  });
  const parEtape = (f: (b: string, m: MesureEtape) => string[]) => [ref, cand].flatMap((b) => (r.etapes[b] ?? []).flatMap((m) => f(b, m).map((l) => `- ${b} étape ${m.k} : ${l}`)));
  const lectures = parEtape((_, m) => [...m.fuites_a_verifier, ...(m.lecture?.partielles ?? []).map((p) => `pièce lue en partie, ${p}`), ...(m.lecture?.pages_inconnues ?? []).map((p) => `nombre de pages inconnu, ${p}`)]);
  const questions = parEtape((_, m) => m.mesure.questions_texte.map((q) => q.trim().replace(/\s*\n\s*/g, ' ')));
  const affaiblisListe = parEtape((_, m) => {
    const a = m.tests_affaiblis; if (!a) return [];
    const l = [...a.fichiers_supprimes.map((f) => `fichier supprimé ${f}`), ...a.tests_retires.map((f) => `test retiré ${f}`), ...a.skip_only.map((f) => `.skip/.only ajouté ${f}`)];
    return l.length ? [l.join(' ; ')] : [];
  });
  const relu = (x: SortieJugee) => (x.verdict_ecran ? ` (relu sur la preuve, ${x.verdict_ecran} au juge de l'écran, L882)` : '');
  const sorties = [ref, cand].flatMap((b) => (r.jugement?.meca[b]?.sorties ?? []).filter((x) => x.verdict !== 'oui')
    .map((x) => `- ${b} étape ${x.k} : ${x.verdict}${relu(x)} — ${x.sortie} (${x.preuve})`));
  const absent = r.jugement_echec ? ` (${r.jugement_echec})` : ''; // L1098 : pourquoi
  const remplaces = !r.jugement ? ['- juge absent'] : (r.jugement.remplaces ?? []).length ? r.jugement.remplaces!.map((t) => `- ${t}`) : ['- aucun'];
  return [`# Séquence ${r.sequence} ${e.date} — ${cand} contre ${ref} — ${v.vert ? 'VERT' : 'ROUGE'}`, '', ...(e.environnement ? [...e.environnement, ''] : []), `Empreinte de v2 : ${e.empreinte}`, `Passage : ${r.run}`, `Répétition ${e.repetition ?? 1}/${e.repetitions ?? 1}`, '',
    j ? `Juge aveugle (deux ordres, R39) : préféré ${avisLu(j, 'prefere')} ; écran ${avisLu(j, 'ui')} ; défauts bloquants/majeurs/mineurs ${bc((b) => (j.defauts[b] ? `${j.defauts[b].bloquants}/${j.defauts[b].majeurs}/${j.defauts[b].mineurs}` : '–'))}` : `Juge aveugle : absent${absent}`, '',
    `| Étape | Régressions ${rc} (rouges/disparus) | Affaiblis ${rc} | Nouveaux ${rc} | Lecture ${rc} | Build ${rc} | Duplication ${rc} | Fichiers > 400 ${rc} | Temps ${rc} | App + Playwright ${rc} |`,
    '|---|---|---|---|---|---|---|---|---|---|', zero, ...lignes, '', '| Critère | Valeur | Seuil | Résultat |', '|---|---|---|---|',
    ...v.criteres.map((x) => `| ${x.nom} | ${x.valeur} | ${x.seuil} | ${x.ok ? 'ok' : x.bloquant ? '**ROUGE**' : 'en dessous (indicatif)'} |`), '', ...lignesTailleDiff(pairesEtapes(r.etapes, ref, cand), ref, cand), // L1090
    ...lignesAgentsLecture(r, ref, cand), // L1125
    ...([['Lectures à vérifier', lectures], ['Questions posées', questions], ['Tests affaiblis', affaiblisListe], ['Sorties attendues non vérifiées (non, incertain)', sorties]] as const).flatMap(([titre, l]) => (l.length ? [`## ${titre}`, '', ...l, ''] : [])),
    `## Tests remplacés (R28), non comptés pour ${ref} ni pour ${cand}`, '', ...remplaces, ''].join('\n');
}

/** Ligne `historique.jsonl` d'une séquence : `bancs` = [id de la séquence], jamais hebdo ni frais ; `solution` (L1089) : sha de la solution de référence des témoins. */
export const ligneSequence = (v: Verdict, e: LignePassage & { date: string; empreinte: string; candidat: string; reference: string; modele_candidat: string; repetition: number; repetitions: number; modeles_exacts?: ModelesExacts }) =>
  ligneHistorique(v, { type: 'sequence', ...e, bancs: [e.sequence], hebdo: false, frais: 0 });

/** Verdict, rapport (md et json) dans `rapports/` et ligne d'historique d'une séquence passée. */
export function conclureSequence(racine: string, r: ResultatSequence, ref: string, cand: string, e: { maintenant: Date; empreinte: string; modele_candidat: string; repetition?: number; repetitions?: number; alias?: Record<string, string>; version?: string; juge?: string; out?: (l: string) => void;
  cumul?: Cumul }): Verdict {
  const v = verdictSequence(r, ref, cand, e.cumul), repetition = e.repetition ?? 1, repetitions = e.repetitions ?? 1, nom = `${r.run}-${r.sequence}-r${repetition}`, base = join(racine, 'rapports', nom);
  const env = environnement(e.version ?? versionClaude(), e.alias ?? {}, [ref, cand].flatMap((b) => (r.etapes[b] ?? []).map((x) => ({ ...x.mesure, bras: b }))), { alias: e.juge ?? '?', jugements: [r.jugement] }); // le dernier argument : les juges
  const entete = enteteEnvironnement(env, passagePrecedent(racine, nom)); mkdirSync(join(racine, 'rapports'), { recursive: true });
  writeFileSync(`${base}.md`, rapportSequence(r, ref, cand, v, { date: parisJour(e.maintenant).jour, empreinte: e.empreinte, repetition, repetitions, environnement: entete }));
  writeFileSync(`${base}.json`, JSON.stringify({ verdict: v, environnement: env, repetition, repetitions, resultat: r }, null, 2)); // repetitions : revue L1093
  if (entete[0].startsWith('⚠')) e.out?.(entete[0]); // ⚠ sur la sortie aussi
  appendFileSync(join(racine, 'historique.jsonl'), `${ligneSequence(v, { date: e.maintenant.toISOString(), empreinte: e.empreinte, candidat: cand, reference: ref, modele_candidat: e.modele_candidat, ...ligneDuPassage(r), repetition, repetitions, modeles_exacts: modelesExacts(env) })}\n`);
  return v;
}

/** Une répétition qui n'a pas pu se terminer : ligne rouge dans l'historique (un run sans ses N lignes n'autorise jamais la publication).
 * `modeles_exacts` lus dans les étapes jouées avant l'interruption, « id non lu » pour un bras qu'aucune session n'a fait parler. */
export function echecRepetition(racine: string, e: { message: string; run: string; sequence: string; repetition: number; repetitions: number; maintenant: Date; empreinte: string; candidat: string; reference: string; modele_candidat: string;
  etapes?: Record<string, MesureEtape[]> }): Verdict {
  const modeles_exacts = modelesExacts(environnement('', {}, [e.reference, e.candidat].flatMap((b) => [{ bras: b }, ...(e.etapes?.[b] ?? []).map((x) => ({ ...x.mesure, bras: b }))])));
  const v: Verdict = { vert: false, criteres: [{ nom: `répétition non terminée : ${e.message.split('\n')[0]}`, valeur: 'interrompue', seuil: 'terminée', ok: false, bloquant: true }] };
  appendFileSync(join(racine, 'historique.jsonl'), `${ligneSequence(v, { date: e.maintenant.toISOString(), empreinte: e.empreinte, candidat: e.candidat, reference: e.reference, modele_candidat: e.modele_candidat, sequence: e.sequence, run: e.run, repetition: e.repetition, repetitions: e.repetitions, modeles_exacts })}\n`);
  return v;
}
