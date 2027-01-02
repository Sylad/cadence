// L1382 : ce que les runs et les lignes d'un lot donnent à compter (docs/salle.md, « Calculations ») : la moyenne de chaque étape, où passe le temps, le
// coût du jour, la journée des machines et l'histoire d'un lot. Des fonctions pures ; une valeur inconnue n'est jamais comptée pour zéro.
import { addDays, toDay } from '../dates.js';
import { estIntegration, parObjet } from './salle-evenements.js';
import { defautsDuRefus, motNu, verdictConforme, type JournalDuLot, type Journal, type LigneDuLot } from './salle-lignes.js';
import { colonneDe } from './salle-lots.js';
import { MINUTE, type RunDuLot, type Runs } from './salle-runs.js';
import type { ColonneTravail, CoutsSalle, DonneesComplement, GroupeTemps, JourneeMachine, Moyennes, PassageLot, TempsSalle } from './salle-types.js';

const JOURS = 14, FENETRE_MS = JOURS * 24 * 3600_000;
/** Sous ce nombre de mesures, ou de lots, rien n'est affirmé. */
const MESURES_MIN = 5;
const iso = (t: number): string => new Date(t).toISOString();
const jour = (t: number): string => toDay(new Date(t));
const cents = (n: number): number => Math.round(n * 100) / 100;
const somme = (l: readonly number[]): number => l.reduce((a, b) => a + b, 0);

/** Un morceau du temps d'un lot ; `fin` infinie : en cours. */
interface Morceau { etape: PassageLot['etape']; debut: number; fin: number; run?: RunDuLot; resultat?: string; defauts?: number }

const dits = (revue: LigneDuLot, suite: readonly LigneDuLot[]): Pick<Morceau, 'resultat' | 'defauts'> => {
  const verdict = verdictConforme(revue.e.texte);
  if (verdict !== false) return { resultat: verdict ? 'conforme' : 'sans verdict' };
  const prochaine = suite.findIndex((l) => motNu(l.e) === 'revue'), defauts = defautsDuRefus(revue.e, suite.slice(0, prochaine < 0 ? undefined : prochaine).map((l) => l.e));
  return { resultat: 'à corriger', ...(defauts === undefined ? {} : { defauts }) };
};

type Paroles = JournalDuLot['parlantes'];
/** Un passage sur place ; `mesure` : fini par la ligne qui le finit (REVUE, CORRIGÉ-SUR-PLACE), et non par une autre qui a mis le lot ailleurs. */
type SurPlace = Morceau & { mesure: boolean };

/**
 * La relecture commencée à la ligne `i` : jusqu'à sa REVUE. Une preuve de Codex peut précéder le verdict ou s'y substituer : sans REVUE, elle finit la
 * relecture. Toute autre ligne parlante du lot l'interrompt.
 */
function relectureDe(paroles: Paroles, i: number): SurPlace {
  const debut = paroles[i]!.t, suite = paroles.slice(i + 1), k = suite.findIndex((p) => motNu(p.e) !== 'codex-prouve'), fin = k < 0 ? undefined : suite[k];
  if (fin && motNu(fin.e) === 'revue') return { etape: 'relecture', debut, fin: fin.t, mesure: true, ...dits(fin, suite.slice(k + 1)) };
  return { etape: 'relecture', debut, fin: (k === 0 ? fin : suite[0])?.t ?? Infinity, mesure: false };
}

/** Les lignes qu'une correction sur place écrit en route, reprise ou jugée sur ses commits, et la preuve de Codex : aucune ne la finit. */
const EN_COURS = new Set(['correction-sur-place', 'codex-prouve']);

/** La correction sur place commencée à la ligne `i`, reprises comprises : jusqu'à CORRIGÉ-SUR-PLACE ; toute autre ligne parlante du lot l'interrompt. */
function correctionDe(paroles: Paroles, i: number): SurPlace {
  const fin = paroles.slice(i + 1).find((p) => !EN_COURS.has(motNu(p.e)));
  return { etape: 'correction', debut: paroles[i]!.t, fin: fin?.t ?? Infinity, mesure: !!fin && motNu(fin.e) === 'corrige-sur-place' };
}

/** Les relectures et les corrections sur place d'un lot. */
const surPlace = parObjet(({ parlantes }: JournalDuLot): SurPlace[] => {
  let enCorrection = false;
  return parlantes.flatMap((p, i) => {
    const reprise = p.sens === '8a' && enCorrection;
    enCorrection = p.sens === '8a' || (enCorrection && EN_COURS.has(motNu(p.e)));
    if (p.sens === '6') return [relectureDe(parlantes, i)];
    return p.sens === '8a' && !reprise ? [correctionDe(parlantes, i)] : [];
  });
});

/** Les séjours d'un run dans ses Tests (Porte et Intégré), bornés par sa fin. */
const testsDe = (r: RunDuLot, fin: number): { debut: number; fin: number }[] => (r.etat?.passages ?? []).filter((p) => colonneDe(p.nom) === 'tests')
  .map((p) => ({ debut: Date.parse(p.debut), fin: Math.min(fin, p.fin ? Date.parse(p.fin) : Infinity) })).filter((p) => p.fin > p.debut);

/** Le temps où un run attendait : entre sa question et la réponse, ou entre deux étapes de son état (il s'était arrêté). */
function pausesDe(r: RunDuLot): { debut: number; fin: number }[] {
  const passages = r.etat?.passages ?? [], pauses = passages.flatMap((p, i) => (p.fin && passages[i + 1] ? [{ debut: Date.parse(p.fin), fin: Date.parse(passages[i + 1]!.debut) }] : []));
  r.lignes.forEach((l, i) => {
    const reponse = motNu(l.e) === 'question' ? r.lignes.slice(i + 1).find((x) => motNu(x.e) === 'repondu') : undefined;
    if (reponse) pauses.push({ debut: l.t, fin: reponse.t });
  });
  return pauses.filter((p) => p.fin > p.debut);
}

/** La fin d'un run ; quand rien ne la dit : la première ligne qui suit, sinon le run suivant, sinon il est encore en cours. */
function finDe(r: RunDuLot, suivant: RunDuLot | undefined): number {
  if (r.fin !== undefined) return r.fin;
  if (r.etat) return r.etat.arret ?? Infinity;
  return r.lignes.find((l) => l.t > r.debut)?.t ?? suivant?.debut ?? Infinity;
}

/** Un run en morceaux : ses Tests, ses attentes, et le reste en Code, ou en Correction quand son lot était refusé à son lancement. */
function morceauxDuRun(r: RunDuLot, suivant: RunDuLot | undefined): Morceau[] {
  const fin = finDe(r, suivant), etape = r.refuse ? 'correction' : 'code', morceaux: Morceau[] = [];
  const coupes = [...testsDe(r, fin).map((c) => ({ ...c, etape: 'tests' as const })), ...pausesDe(r).map((c) => ({ ...c, etape: 'attente' as const }))].sort((a, b) => a.debut - b.debut);
  let ici = r.debut;
  for (const c of coupes) {
    const debut = Math.max(c.debut, ici), bout = Math.min(c.fin, fin);
    if (bout <= debut) continue;
    if (debut > ici) morceaux.push({ etape, debut: ici, fin: debut, run: r });
    if (c.etape === 'tests') morceaux.push({ ...c, debut, fin: bout, run: r });
    ici = bout;
  }
  if (fin > ici) morceaux.push({ etape, debut: ici, fin, run: r });
  return morceaux;
}

/** Le temps d'un lot, de son premier lancement à son premier INTÉGRÉ ; `ouvert` : pas encore intégré, sa borne est maintenant. */
interface Parcours { debut: number; borne: number; ouvert: boolean; morceaux: Morceau[]; runs: RunDuLot[] }

/** Où s'arrête un lot : à son intégration, à la dernière lecture d'une machine qu'on ne lit plus, sinon maintenant. */
function borneDe(debut: number, runs: readonly RunDuLot[], j: JournalDuLot | undefined, maintenant: number): { borne: number; ouvert: boolean } {
  const integre = j?.lignes.find((l) => l.t >= debut && estIntegration(l.e))?.t, dernier = runs.at(-1)!;
  if (integre !== undefined) return { borne: integre, ouvert: false };
  if (dernier.etat?.principale && dernier.fin !== undefined) return { borne: dernier.fin, ouvert: false };
  return { borne: dernier.etat?.vivant && dernier.etat.lu && dernier.fin === undefined ? Date.parse(dernier.etat.lu) : maintenant, ouvert: true };
}

/** Des morceaux mis bout à bout, de `debut` à `borne`, sans trou ni recouvrement : ce qui n'est à aucun est de l'attente. */
function boutABout(tous: readonly Morceau[], { debut, borne, ouvert }: Pick<Parcours, 'debut' | 'borne' | 'ouvert'>): Morceau[] {
  const morceaux: Morceau[] = [];
  let ici = debut;
  for (const m of tous) {
    const enCours = ouvert && m.fin === Infinity, de = Math.max(m.debut, ici), a = Math.min(m.fin, borne);
    if (a <= de && !m.resultat && !enCours) continue;
    if (de - ici > MINUTE) morceaux.push({ etape: 'attente', debut: ici, fin: de });
    morceaux.push({ ...m, debut: de, fin: enCours ? Infinity : Math.max(a, de) });
    ici = Math.max(ici, a);
  }
  if (ouvert && morceaux.at(-1)?.fin !== Infinity) morceaux.push({ etape: 'attente', debut: ici, fin: Infinity });
  if (!ouvert && borne - ici > MINUTE) morceaux.push({ etape: 'attente', debut: ici, fin: borne });
  return morceaux;
}

/** Le parcours d'un lot. null : aucun run lu. */
function parcoursDe(cle: string, runs: Runs, journal: Journal, maintenant: number, portes = false): Parcours | null {
  const siens = runs.duLot(cle, portes), j = journal.lots.get(cle);
  if (!siens.length) return null;
  const lance = j?.lignes.find((l) => motNu(l.e) === 'lance')?.t ?? Infinity, debut = Math.min(lance, siens[0]!.debut), { borne, ouvert } = borneDe(debut, siens, j, maintenant);
  const tous = [...siens.flatMap((r, i) => morceauxDuRun(r, siens[i + 1])), ...(j ? surPlace(j) : [])].filter((m) => m.debut >= debut && (m.debut < borne || (m.debut === borne && m.fin === Infinity)))
    .sort((a, b) => a.debut - b.debut || a.fin - b.fin);
  return { debut, borne, ouvert, morceaux: boutABout(tous, { debut, borne, ouvert }), runs: siens.filter((r) => r.debut <= borne) };
}

/** P15 : les passages d'un lot et son total ; null : aucun de ses runs n'est lu. */
export function histoireDe(cle: string, runs: Runs, journal: Journal, maintenant: Date): { passages: PassageLot[]; total: { duree: number; cout?: number; auMoins: boolean } } | null {
  const p = parcoursDe(cle, runs, journal, maintenant.getTime(), true), poses = new Set<RunDuLot>();
  if (!p) return null;
  const passages = p.morceaux.map((m): PassageLot => {
    const pose = m.run && m.etape !== 'tests' && !poses.has(m.run) ? m.run : undefined, cout = pose?.etat?.cout;
    if (pose) poses.add(pose);
    return { etape: m.etape, debut: iso(m.debut), ...(m.fin === Infinity ? {} : { fin: iso(m.fin) }), ...(cout === undefined ? {} : { cout }),
      ...(m.resultat ? { resultat: m.resultat } : {}), ...(m.defauts === undefined ? {} : { defauts: m.defauts }) };
  });
  const couts = p.runs.flatMap((r) => (r.etat?.cout === undefined ? [] : [r.etat.cout]));
  // un run en vol coûte encore ; le coût d'une relecture n'est écrit nulle part
  const auMoins = couts.length < p.runs.length || p.runs.some((r) => r.etat?.enVol && r.fin === undefined) || p.morceaux.some((m) => m.etape === 'relecture');
  return { passages, total: { duree: Math.round((p.borne - p.debut) / MINUTE), ...(couts.length ? { cout: cents(somme(couts)) } : {}), auMoins } };
}

/** Les mesures d'un run (P7) : une par étape ; aucune d'un run dont les étapes ne sont pas lues, qui a posé une question ou n'a pas rendu son travail. */
function mesurerRun(r: RunDuLot, de: number, a: number, m: Record<ColonneTravail, number[]>): void {
  if (!r.etat?.passages || r.fin === undefined || r.question || r.rate || r.fin < de || r.fin > a || jour(r.debut) !== jour(r.fin)) return;
  const tests = testsDe(r, r.fin), duree = somme(tests.map((t) => t.fin - t.debut));
  if (tests.length) m.tests.push(duree / MINUTE);
  m[r.refuse ? 'correction' : 'code'].push((r.fin - r.debut - duree) / MINUTE);
}

/** P7 : la moyenne arithmétique exacte de chaque étape sur 14 × 24 h ; null sous 5 mesures, et en tout quand aucune étape n'en a 5. */
export function moyennesDe(runs: Runs, journal: Journal, maintenant: Date): Moyennes | null {
  const a = maintenant.getTime(), de = a - FENETRE_MS, m: Record<ColonneTravail, number[]> = { code: [], tests: [], relecture: [], correction: [] };
  for (const cle of new Set(runs.lus.map((r) => r.cle))) for (const r of runs.duLot(cle)) mesurerRun(r, de, a, m);
  for (const j of journal.lots.values()) {
    if (j.lignes.at(-1)!.t < de) continue;
    for (const p of surPlace(j)) if (p.mesure && p.fin >= de && p.fin <= a && jour(p.debut) === jour(p.fin)) m[p.etape as ColonneTravail].push((p.fin - p.debut) / MINUTE);
  }
  const moyenne = (l: number[]) => (l.length < MESURES_MIN ? null : { minutes: somme(l) / l.length, mesures: l.length });
  const toutes: Moyennes = { code: moyenne(m.code), tests: moyenne(m.tests), relecture: moyenne(m.relecture), correction: moyenne(m.correction) };
  return Object.values(toutes).some(Boolean) ? toutes : null;
}

const ETAPES = ['attente', 'code', 'tests', 'relecture', 'correction'] as const;
type Temps = Record<(typeof ETAPES)[number], number>;
interface TempsDuLot { projet: string; integre: string; total: number; temps: Temps }

/** Le temps d'un lot lancé et intégré le même jour ; null : un autre jour, ou un de ses runs dont les Tests sont inconnus. */
function tempsDuLot(cle: string, j: JournalDuLot, runs: Runs, journal: Journal, maintenant: number): TempsDuLot | null {
  const lance = j.lignes.find((l) => motNu(l.e) === 'lance')?.t, integre = Date.parse(j.integre!);
  if (lance === undefined || lance > integre || jour(lance) !== jour(integre)) return null;
  const p = parcoursDe(cle, runs, journal, maintenant);
  if (!p || p.runs.some((r) => !r.etat?.passages)) return null;
  const temps: Temps = { attente: 0, code: 0, tests: 0, relecture: 0, correction: 0 }, total = p.borne - p.debut;
  for (const m of p.morceaux) if (m.etape !== 'attente') temps[m.etape] += m.fin - m.debut;
  temps.attente = Math.max(0, total - somme(Object.values(temps)));
  return { projet: cle.slice(0, cle.indexOf(':')), integre: jour(integre), total, temps };
}

/** La moyenne d'un groupe de lots, en minutes entières dont la somme est le total arrondi : l'écart d'arrondi va à la plus grande. */
function groupe(nom: string, lots: readonly TempsDuLot[]): GroupeTemps {
  const moyenne = (l: number[]) => somme(l) / lots.length / MINUTE, g = { nom, lots: lots.length, attente: 0, code: 0, tests: 0, relecture: 0, correction: 0 };
  const exactes = ETAPES.map((e) => ({ e, v: moyenne(lots.map((l) => l.temps[e])) }));
  for (const { e, v } of exactes) g[e] = Math.round(v);
  const plusGrande = exactes.reduce((x, y) => (y.v > x.v ? y : x)).e;
  g[plusGrande] += Math.round(moyenne(lots.map((l) => l.total))) - somme(ETAPES.map((e) => g[e]));
  return g;
}

/** P9 : où passe le temps d'un lot : ceux d'aujourd'hui, sinon (moins de 5) ceux de 14 jours ; le projet qui a pris le plus de temps, puis les autres. */
export function tempsDe(runs: Runs, journal: Journal, maintenant: Date): TempsSalle {
  const t = maintenant.getTime(), aujourdhui = toDay(maintenant), depuis = addDays(aujourdhui, 1 - JOURS);
  const lus = new Set(runs.lus.map((r) => r.cle)); // un lot sans run lu a des Tests inconnus : il n'est pas même parcouru
  const lots = [...journal.lots].flatMap(([cle, j]) => {
    const l = j.integre && lus.has(cle) && jour(Date.parse(j.integre)) >= depuis ? tempsDuLot(cle, j, runs, journal, t) : null;
    return l ? [l] : [];
  });
  const duJour = lots.filter((l) => l.integre === aujourdhui), fenetre = duJour.length >= MESURES_MIN ? 1 : JOURS, retenus = fenetre === 1 ? duJour : lots;
  if (retenus.length < MESURES_MIN) return { fenetre, groupes: [] };
  const totaux = new Map<string, number>();
  for (const l of retenus) totaux.set(l.projet, (totaux.get(l.projet) ?? 0) + l.total);
  const premier = [...totaux].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0], autres = retenus.filter((l) => l.projet !== premier);
  return { fenetre, groupes: [groupe(premier, retenus.filter((l) => l.projet === premier)), ...(autres.length ? [groupe('Autres', autres)] : [])] };
}

/** Les lots qui ont un run, ou une ligne, depuis `minuit` : les seuls dont un run peut être de ce jour. */
function lotsDuJour(runs: Runs, journal: Journal, minuit: number): Set<string> {
  const lots = new Set(runs.lus.filter((r) => r.vivant || (r.fin ?? r.debut) >= minuit).map((r) => r.cle));
  for (const [cle, { lignes }] of journal.lots) if (lignes.at(-1)!.t >= minuit) lots.add(cle);
  return lots;
}

/** Les runs qui ont tourné aujourd'hui, tous lots confondus, dans l'ordre de leur lancement ; d'hier, seulement s'ils vivent encore ou ont fini aujourd'hui. */
export function runsDuJour(runs: Runs, journal: Journal, maintenant: Date): RunDuLot[] {
  const minuit = new Date(maintenant).setHours(0, 0, 0, 0), t = maintenant.getTime();
  return [...lotsDuJour(runs, journal, minuit)].flatMap((cle) => runs.duLot(cle))
    .filter((r) => r.debut <= t && (r.debut >= minuit || (r.fin === undefined ? !!r.etat?.vivant : r.fin >= minuit))).sort((a, b) => a.debut - b.debut || a.cle.localeCompare(b.cle));
}

/** P18 : le coût des runs finis aujourd'hui. Une question n'est pas une fin : le run d'une machine non lue qui attend n'y est pas. */
export function coutsDe(duJour: readonly RunDuLot[], maintenant: Date): CoutsSalle {
  const minuit = new Date(maintenant).setHours(0, 0, 0, 0), couts: CoutsSalle = {}, lots = { code: new Set<string>(), correction: new Set<string>() };
  for (const r of duJour) {
    if (r.fin === undefined || r.fin < minuit || (!r.etat && r.question)) continue;
    const etape = r.refuse ? 'correction' : 'code', c = (couts[etape] ??= { total: 0, lots: 0, sans: 0 }), cout = r.etat?.cout;
    if (cout === undefined) { c.sans++; continue; }
    const projet = r.cle.slice(0, r.cle.indexOf(':'));
    for (const lot of r.etat!.lots?.map((l) => `${projet}:${l}`) ?? [r.cle]) lots[etape].add(lot);
    Object.assign(c, { total: c.total + cout, lots: lots[etape].size });
  }
  for (const c of Object.values(couts)) c.total = cents(c.total); // une fois, à la fin : arrondi à chaque run, l'écart grossit avec leur nombre
  return couts;
}

const libelle = (r: RunDuLot): string => {
  const nom = r.cle.slice(r.cle.indexOf(':') + 1), autres = (r.etat?.lots?.length ?? 1) - 1;
  return nom.startsWith('#') ? 'sans lot' : autres > 0 ? `${nom} + ${autres}` : nom;
};

/** La barre d'un run : pleine s'il occupe encore son lot, arrêtée à la dernière lecture d'une machine qu'on ne lit plus. */
function barreDe(r: RunDuLot): JourneeMachine['barres'][number] {
  const base = { libelle: libelle(r), debut: iso(r.debut) };
  if (r.fin !== undefined) return { ...base, fin: iso(r.fin), genre: 'fini' };
  return r.etat?.vivant ? { ...base, fin: r.etat.lu ?? null, genre: 'cours' } : { ...base, fin: null, genre: 'inconnu' };
}

/** P16 : la journée de chaque machine déclarée ; une machine qu'on ne lit plus garde ses barres, un travail hors lot en a une. */
export function journeeDe(machines: readonly string[], duJour: readonly RunDuLot[], complement: DonneesComplement | null): JourneeMachine[] {
  return machines.map((machine) => {
    const nom = machine.toLowerCase(), barres = duJour.filter((r) => r.machine.toLowerCase() === nom).map(barreDe);
    const horsLot = (complement?.travaux ?? []).flatMap((t): typeof barres => (t.machine?.toLowerCase() === nom && t.debut && !Number.isNaN(Date.parse(t.debut))
      ? [{ libelle: t.nom ?? 'travail', debut: iso(Date.parse(t.debut)), fin: null, genre: 'horslot' }] : []));
    return { machine, barres: [...barres, ...horsLot].sort((a, b) => a.debut.localeCompare(b.debut)) };
  });
}
