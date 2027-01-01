// L1298 (D-134) : les chiffres de la salle enrichie, comptés sur les lignes entières des sources déclarées (30 jours, pas les 24 h du fil).
// Une fonction pure : des lignes et un instant. Une valeur est un nombre mesuré ou null ; 0 ne remplace jamais « non mesuré » (un jour sans aucune
// ligne, des machines éteintes, n'a pas « 0 intégré »). Les lignes d'heure seule (jour pas sûr) et les pannes ne mesurent rien.
import { addDays, toDay, type Day } from '../dates.js';
import { SEUILS_DEFAUT, type SeuilsSalle } from './salle-config.js';
import { estIntegration, estLance, estLivraison, estRevue, instantDe, motDe, parAjout, parLigne, parPas } from './salle-evenements.js';
import { estParole, livraisonDe, projetDuLot, verdictConforme } from './salle-lignes.js';
import { rangerLignes, suiviDesRangees, type LigneRangee } from './salle-rangees.js';
import type { LectureSource } from './salle-sources.js';
import type { ChiffresSalle, Evenement, MiseEnLigne, PerformanceSalle } from './salle-types.js';

export interface EntreesChiffres {
  lectures: readonly LectureSource[];
  /** Combien de sources déclarées ne se lisent pas : ce qu'elles disent manque, un 0 des autres n'est alors pas mesuré. */
  illisibles?: number;
  maintenant: Date;
  /** Les projets du dossier et leurs worktrees : une ligne d'un worktree compte pour son projet (lotConnu), comme au fil. */
  connus: readonly string[];
  worktrees?: ReadonlyMap<string, string>;
  /** Les machines déclarées : une ligne sans lot peut nommer la sienne avant son projet (« LIVRÉ tour alpha 1a2b3c4 ») ; son nom n'est jamais un sha. */
  machines?: readonly string[];
  seuils?: SeuilsSalle;
  /** L1382 : les fournées connues par leurs runs : l'intégration du porteur est celle de chacun de ses lots ; elle ne compte ailleurs qu'une fois. */
  fournees?: readonly Fournee[];
}

/** Un run qui porte plusieurs lots, par leurs clés « projet:lot », et l'instant de son lancement. */
export interface Fournee { porteur: string; portes: readonly string[]; debut: number }

/** Une ligne datée : son instant et son jour local, calculés une fois. */

const JOURS = 14;
/** L1382 (P8) : les jours du graphique ; le record est le meilleur de ceux d'avant aujourd'hui. */
const JOURS_PERFORMANCE = 30;
const MINUTE_MS = 60_000;
const FENETRE_MS = 24 * 3600_000;

const unDixieme = (n: number) => Math.round(n * 10) / 10;

function mediane(valeurs: number[]): number | null {
  if (!valeurs.length) return null;
  const v = [...valeurs].sort((a, b) => a - b), m = v.length >> 1;
  return unDixieme(v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2);
}

/** Le jour local d'une ligne. */
const jourDe = parLigne((e) => toDay(new Date(e.heure)));

const mesure = (e: Evenement) => !e.panne && !e.heureSeule;

/** Les lignes qui comptent, jusqu'à la fin d'aujourd'hui ; rangées, celles de demain (l'heure d'avance d'une horloge) sont à la fin. */
const jusquA = (lignes: readonly LigneRangee[], aujourdhui: Day): readonly LigneRangee[] => ((lignes.at(-1)?.jour ?? '') > aujourdhui ? lignes.filter((l) => l.jour <= aujourdhui) : lignes);

const plusTot = (evs: readonly Evenement[], depuis: number): number => evs.reduce((min, e) => (mesure(e) ? Math.min(min, instantDe(e)) : min), depuis);
const premierInstant = parAjout((evs) => plusTot(evs, Infinity), (avant, neuves) => plusTot(neuves, avant));

/**
 * Le premier jour qu'une source donne en entier : null quand elle est lue depuis son début. Lue à partir de son milieu (plus de 8 Mio), elle a perdu
 * le début de son plus vieux jour ; sans une ligne datée, aucun jour n'est entier.
 */
function premierJourEntier(s: LectureSource): Day | null {
  if (!s.tronque) return null;
  const premiere = premierInstant(s.evs);
  return premiere === Infinity ? '9999-12-31' as Day : addDays(toDay(new Date(premiere)), 1);
}

/** Les sources avec leur premier jour entier, et les lignes de leurs seuls jours entiers : une source lue en partie ne retire rien aux autres. */
function joursEntiers(o: EntreesChiffres, lues: readonly LigneRangee[], aujourdhui: Day) {
  const sources = o.lectures.map((s) => ({ evs: s.evs, entier: premierJourEntier(s) })), seule = sources.length === 1 ? sources[0]!.entier : null;
  let lignes = lues;
  if (seule !== null) lignes = lues.filter((l) => l.jour >= seule);
  else if (sources.some((s) => s.entier !== null)) lignes = jusquA(rangerLignes(sources.flatMap(({ evs, entier }) => (entier === null ? evs : evs.filter((e) => jourDe(e) >= entier))), o), aujourdhui);
  // une source lue en partie qui écrit des intégrations manque aux jours d'avant : ils ne sont pas mesurés, quoi qu'en disent les autres
  const coupes = sources.flatMap(({ evs, entier }) => (entier !== null && evs.some(estIntegration) ? [entier] : []));
  const premier = [...(lignes[0] ? [lignes[0].jour] : []), ...coupes].sort().at(-1) ?? null;
  return { lignes, premier, incomplet: incompletDe(o) };
}

/** Une source manque, ou n'a pas `jour` en entier : un 0 de ce jour n'est pas mesuré. */
function incompletDe(o: EntreesChiffres): (jour: Day) => boolean {
  const entiers = o.lectures.map(premierJourEntier);
  return (jour) => !!o.illisibles || entiers.some((entier) => entier !== null && entier > jour);
}

/** Un LANCÉ et le départ de son run : 10 min au plus (salle-runs.ts). */
const ECART_MS = 10 * MINUTE_MS;

/**
 * Les lots que porte la fournée d'une intégration : la dernière partie avant elle, dont le porteur n'a pas été relancé seul depuis. Un porté qui a parlé
 * depuis en est sorti.
 */
function portesAu(t: number, fournees: readonly Fournee[], lancee: number, parole: (lot: string) => number): string[] {
  const f = fournees.filter((x) => x.debut <= t + MINUTE_MS).sort((a, b) => a.debut - b.debut).at(-1);
  return !f || lancee > f.debut + ECART_MS ? [] : f.portes.filter((lot) => parole(lot) <= f.debut);
}

/** Le premier INTÉGRÉ de chaque lot, les lignes étant dans l'ordre du temps. L1382 (§ 3 de la fiche) : celui d'une fournée vaut pour les lots qu'elle porte. */
function premieresIntegrations(lues: readonly LigneRangee[], fournees: readonly Fournee[]): Map<string, LigneRangee> {
  const premieres = new Map<string, LigneRangee>(), parLot = new Map<string, Fournee[]>(), lancees = new Map<string, number>(), paroles = new Map<string, number>();
  for (const f of fournees) parLot.set(f.porteur, [...(parLot.get(f.porteur) ?? []), f]);
  const portes = new Set(fournees.flatMap((f) => f.portes)), garder = (lot: string, l: LigneRangee) => { if (!premieres.has(lot)) premieres.set(lot, l); };
  for (const l of lues) {
    const { lot } = l.e;
    if (portes.has(lot) && estParole(l.e)) paroles.set(lot, l.t);
    if (parLot.has(lot) && estLance(l.e)) lancees.set(lot, l.t);
    if (!lot || !estIntegration(l.e) || premieres.has(lot)) continue;
    garder(lot, l);
    for (const porte of portesAu(l.t, parLot.get(lot) ?? [], lancees.get(lot) ?? -Infinity, (x) => paroles.get(x) ?? -Infinity)) garder(porte, l);
  }
  return premieres;
}

const joursLus = parPas(() => new Set<Day>(), (jours, l: LigneRangee) => { jours.add(l.jour); });

/**
 * Les lots intégrés, par jour ; un lot compte le jour de son premier INTÉGRÉ (L1382 : intégré deux jours, il comptait deux fois). Un jour lu sans
 * intégration a un ensemble vide, un jour sans ligne n'a pas d'entrée. L1347 (L1323) : un lot qu'une source écrit sans son projet (« L1 ») et une autre
 * avec (« alpha:L1 ») compte une fois ; deux projets qui ont chacun leur L1, deux fois.
 */
function lotsParJour(lignes: readonly LigneRangee[], depuis: Day | null, premieres: ReadonlyMap<string, LigneRangee>): Map<Day, Set<string>> {
  const jours = new Map<Day, Set<string>>();
  for (const jour of joursLus(lignes)) if (depuis !== null && jour >= depuis) jours.set(jour, new Set());
  for (const [lot, l] of premieres) jours.get(l.jour)?.add(lot);
  for (const lots of jours.values()) {
    const avecProjet = new Set([...lots].flatMap((l) => (l.includes(':') ? [l.slice(l.indexOf(':') + 1)] : [])));
    for (const l of lots) if (avecProjet.has(l)) lots.delete(l);
  }
  return jours;
}

/** Le meilleur des jours du graphique d'avant `aujourdhui` ; à égalité le plus récent ; null quand aucun n'a de ligne. */
function recordDe(jours: Map<Day, Set<string>>, aujourdhui: Day): { n: number; jour: Day } | null {
  let record: { n: number; jour: Day } | null = null;
  for (let i = JOURS_PERFORMANCE - 1; i >= 1; i--) {
    const jour = addDays(aujourdhui, -i), n = jours.get(jour)?.size;
    if (n !== undefined && n >= (record?.n ?? 0)) record = { n, jour };
  }
  return record;
}

/** Ce que les lots d'un jour ont donné : ceux dont la première REVUE avec verdict est de ce jour, et la durée de ceux dont le premier INTÉGRÉ l'est. */
interface Jugement { n: number; sur: number }

/**
 * L1382 : du premier coup, par jour : parmi les lots dont la première REVUE avec verdict est de ce jour, ceux qu'elle dit conformes. Un jour sans lot
 * jugé n'a pas d'entrée. Une fournée est jugée par son porteur, une fois ; un lot qui a sa propre REVUE en est sorti.
 */
const premiersCoups = parPas(() => ({ juges: new Set<string>(), jours: new Map<Day, Jugement>() }), ({ juges, jours }, l: LigneRangee) => {
  const verdict = l.e.lot && estRevue(l.e) && !juges.has(l.e.lot) ? verdictConforme(l.e.texte) : null;
  if (verdict === null) return;
  juges.add(l.e.lot);
  const j = jours.get(l.jour) ?? { n: 0, sur: 0 };
  jours.set(l.jour, { n: j.n + (verdict ? 1 : 0), sur: j.sur + 1 });
});

function premierCoupDe(j: Jugement | undefined, s: SeuilsSalle): ChiffresSalle['premierCoup'] {
  const { n, sur } = j ?? { n: 0, sur: 0 };
  return { n, sur, pourcent: sur ? unDixieme((100 * n) / sur) : null, rouge: sur >= s.premierCoupDes && 100 * n < s.premierCoup * sur,
    borne: { sousPourcent: s.premierCoup, desLots: s.premierCoupDes } };
}

/** Le premier LANCÉ lu de chaque lot. */
const premiersLances = parPas(() => new Map<string, number>(), (lances, l: LigneRangee) => { if (l.e.lot && estLance(l.e) && !lances.has(l.e.lot)) lances.set(l.e.lot, l.t); });

/** Par jour, les durées des lots, du premier LANCÉ lu au premier INTÉGRÉ ; un lot sans LANCÉ lu avant lui est hors du calcul. */
function durees(lues: readonly LigneRangee[], premieres: ReadonlyMap<string, LigneRangee>): Map<Day, number[]> {
  const lances = premiersLances(lues), jours = new Map<Day, number[]>();
  for (const [lot, fin] of premieres) {
    const debut = lances.get(lot);
    if (fin.e.lot !== lot || debut === undefined || debut > fin.t) continue; // porté : la fournée compte une fois, par son porteur
    jours.set(fin.jour, [...(jours.get(fin.jour) ?? []), (fin.t - debut) / MINUTE_MS]);
  }
  return jours;
}

function delaiDe(duJour: number[], s: SeuilsSalle): ChiffresSalle['delai'] {
  const minutes = mediane(duJour);
  return { minutes, lots: duJour.length, rouge: minutes !== null && minutes >= s.delai, borne: { desMinutes: s.delai } };
}

/** Les mots qui mettent un lot en revue (liste fermée, journal du moteur) ; « RÉPONDU » : la réponse du lead à la QUESTION d'un run avant sa revue. */
const MIS_EN_REVUE: readonly string[] = ['fini', 'a_revoir', 'répondu', 're-revue'];

/**
 * Chaque REVUE et son attente depuis la dernière mise en revue de son lot (MIS_EN_REVUE) qu'aucune REVUE n'a encore servie : une mise en revue sert une
 * seule REVUE, un LANCÉ la retire (le lot est reparti). Une REVUE sans elle est hors du calcul.
 */
const attentes = parPas(() => ({ mises: new Map<string, number>(), servies: [] as { t: number; minutes: number }[] }), ({ mises, servies }, l: LigneRangee) => {
  if (!l.e.lot) return;
  if (MIS_EN_REVUE.includes(motDe(l.e.type))) mises.set(l.e.lot, l.t);
  else if (estLance(l.e)) mises.delete(l.e.lot);
  else if (estRevue(l.e)) {
    const mise = mises.get(l.e.lot);
    mises.delete(l.e.lot);
    if (mise !== undefined) servies.push({ t: l.t, minutes: (l.t - mise) / MINUTE_MS });
  }
});

/** Les attentes des REVUE des 24 h glissantes ; leur mise en revue peut dater d'avant. */
function attenteDe(lignes: readonly LigneRangee[], maintenant: Date, s: SeuilsSalle): ChiffresSalle['attenteRelecture'] {
  const debut = maintenant.getTime() - FENETRE_MS, vues = (lignes.at(-1)?.t ?? -Infinity) >= debut;
  const durees = attentes(lignes).servies.filter((x) => x.t >= debut).map((x) => x.minutes);
  const minutes = mediane(durees);
  return { minutes, relectures: vues ? durees.length : null, rouge: minutes !== null && minutes >= s.attente, borne: { desMinutes: s.attente } };
}

/** La dernière livraison du jour de chaque projet, la plus récente d'abord ; null quand des lignes LIVRÉ existent sans qu'aucune nomme un projet. */
function enLigneDe(livrees: readonly LigneRangee[], o: EntreesChiffres): MiseEnLigne[] | null {
  const parProjet = new Map<string, MiseEnLigne>();
  for (const { e } of livrees) {
    const { projet, sha } = livraisonDe(e, o);
    if (projet) parProjet.set(projet, { projet, heure: e.heure, sha });
  }
  if (livrees.length && !parProjet.size) return null;
  return [...parProjet.values()].sort((a, b) => b.heure.localeCompare(a.heure) || a.projet.localeCompare(b.projet));
}

/** L1382 (P10) : les mises en ligne du jour, une par ligne LIVRÉ ; `hier` null : aucune ligne hier, ou jour lu en partie. */
function livraisonsDe(lignes: readonly LigneRangee[], jours: ReadonlyMap<Day, unknown>, aujourdhui: Day, o: EntreesChiffres): NonNullable<ChiffresSalle['livraisons']> {
  const hier = addDays(aujourdhui, -1), livrees = lignes.filter((l) => estLivraison(l.e));
  const liste = livrees.filter((l) => l.jour === aujourdhui).reverse().map(({ e }) => {
    const { projet, sha } = livraisonDe(e, o);
    return { projet: projet ?? '', heure: e.heure, ...(sha ? { sha } : {}) };
  });
  return { n: liste.length, hier: jours.has(hier) ? livrees.filter((l) => l.jour === hier).length : null, liste };
}

/**
 * Les lots distincts intégrés sur les 14 jours de `parJour`, par projet, du plus grand nombre au plus petit. Un lot qui ne nomme aucun projet n'est
 * à aucune ligne ; des lots intégrés dont aucun n'en nomme un : non mesuré (null), pas une liste vide.
 */
function parProjetDe(jours: Map<Day, Set<string>>, premier: Day | null, debut: Day, o: EntreesChiffres): ChiffresSalle['parProjet'] {
  if (premier === null || ![...jours.keys()].some((j) => j >= debut)) return { depuis: null, projets: null };
  const lots = new Set([...jours].flatMap(([j, l]) => (j >= debut ? [...l] : []))), n = new Map<string, number>();
  for (const lot of lots) { const p = projetDuLot(lot, o); if (p) n.set(p, (n.get(p) ?? 0) + 1); }
  if (lots.size && !n.size) return { depuis: null, projets: null };
  return { depuis: premier > debut ? premier : debut,
    projets: [...n].map(([projet, k]) => ({ projet, n: k })).sort((a, b) => b.n - a.n || a.projet.localeCompare(b.projet)) };
}

/** Combien de lots intégrés aujourd'hui (null : aucune ligne), et le record ; rouge à partir de l'heure des seuils, et si toutes les sources se lisent. */
function integresDe(n: number | null, record: { n: number; jour: Day } | null, o: EntreesChiffres, s: SeuilsSalle): ChiffresSalle['integres'] {
  const rouge = n !== null && record !== null && !o.illisibles && o.maintenant.getHours() >= s.integresDes && 100 * n < s.integres * record.n;
  return { n, record, rouge, borne: { sousPourcentDuRecord: s.integres, desHeure: s.integresDes } };
}

/** Les étapes d'un jour qui a des lignes ; `misEnLigne` est null dès qu'une ligne LIVRÉ ne dit pas de quel projet : le compte n'est pas sûr. */
function etapesDe(duJour: readonly LigneRangee[], integres: number | null, o: EntreesChiffres): ChiffresSalle['etapes'] {
  const revues = duJour.filter((l) => estRevue(l.e)), conformes = revues.filter((l) => verdictConforme(l.e.texte) === true).length;
  const livres = duJour.filter((l) => estLivraison(l.e)).map((l) => livraisonDe(l.e, o).projet);
  return { lances: duJour.filter((l) => estLance(l.e)).length, relus: revues.length, conformes, integres,
    misEnLigne: livres.includes(null) ? null : new Set(livres).size, renvois: revues.length - conformes };
}

const sansZero = <T>(v: T): T | null => (v === 0 ? null : v);

/** Les mises en ligne sans leurs zéros non mesurés. */
function livraisonsSures(l: ChiffresSalle['livraisons'], manque: { aujourdhui: boolean; hier: boolean }): ChiffresSalle['livraisons'] {
  if (!l || (manque.aujourdhui && !l.n)) return null;
  return manque.hier && l.hier === 0 ? { ...l, hier: null } : l;
}

/** Une source manque ou n'est lue qu'en partie : un 0 compté sur les autres n'est pas mesuré, il devient null ; ce qu'elles ont compté reste. */
function sansFauxZero(c: ChiffresSalle, manque: { toujours: boolean; aujourdhui: boolean; hier: boolean }): ChiffresSalle {
  const r = { ...c, livraisons: livraisonsSures(c.livraisons, manque) };
  if (manque.hier) r.attenteRelecture = { ...c.attenteRelecture, relectures: sansZero(c.attenteRelecture.relectures) };
  if (manque.aujourdhui) {
    r.etapes = { ...Object.fromEntries(Object.entries(c.etapes).map(([k, n]) => [k, sansZero(n)])) as ChiffresSalle['etapes'], integres: c.etapes.integres };
    if (!c.premierCoup.sur) r.premierCoup = { ...c.premierCoup, n: null, sur: null };
    r.delai = { ...c.delai, lots: sansZero(c.delai.lots) };
    if (!c.enLigne?.length) r.enLigne = null;
  }
  if (!manque.toujours) return r;
  r.integres = { ...c.integres, n: sansZero(c.integres.n), record: c.integres.record?.n ? c.integres.record : null };
  r.etapes = { ...r.etapes, integres: sansZero(c.etapes.integres) };
  r.parJour = c.parJour.map((j) => ({ ...j, n: sansZero(j.n) }));
  if (!c.parProjet.projets?.length) r.parProjet = { depuis: null, projets: null };
  return r;
}

interface Calculs { chiffres: ChiffresSalle; performance: PerformanceSalle }

/** Les chiffres et les 30 jours de la salle à `maintenant` (docs/salle.md, « Figures ») ; le jour est le jour local. */
export function calculsDeLaSalle(o: EntreesChiffres, rangees: readonly LigneRangee[] = rangerLignes(o.lectures.flatMap((x) => x.evs), o)): Calculs {
  const s = o.seuils ?? SEUILS_DEFAUT, aujourdhui = toDay(o.maintenant), lues = jusquA(rangees, aujourdhui);
  const { lignes, premier, incomplet } = joursEntiers(o, lues, aujourdhui), debut = addDays(aujourdhui, 1 - JOURS), fournees = o.fournees ?? [];
  const premieres = premieresIntegrations(lues, fournees), jours = lotsParJour(lignes, premier, premieres), juges = premiersCoups(lues).jours, delais = durees(lues, premieres);
  const lots = jours.get(aujourdhui), n = lots?.size ?? null, record = recordDe(jours, aujourdhui);
  const duJour = lots ? lignes.filter((l) => l.jour === aujourdhui) : [];
  const chiffres = sansFauxZero({
    depuis: lues[0]?.e.heure ?? null,
    integres: integresDe(n, record, o, s),
    premierCoup: lots ? premierCoupDe(juges.get(aujourdhui), s)
      : { n: null, sur: null, pourcent: null, rouge: false, borne: { sousPourcent: s.premierCoup, desLots: s.premierCoupDes } },
    delai: lots ? delaiDe(delais.get(aujourdhui) ?? [], s) : { minutes: null, lots: null, rouge: false, borne: { desMinutes: s.delai } },
    attenteRelecture: attenteDe(lues, o.maintenant, s),
    etapes: lots ? etapesDe(duJour, n, o)
      : { lances: null, relus: null, conformes: null, integres: null, misEnLigne: null, renvois: null },
    parJour: Array.from({ length: JOURS }, (_, i) => ({ jour: addDays(debut, i), n: jours.get(addDays(debut, i))?.size ?? null })),
    parProjet: parProjetDe(jours, premier, debut, o),
    enLigne: lots ? enLigneDe(duJour.filter((l) => estLivraison(l.e)), o) : null,
    livraisons: lots ? livraisonsDe(lignes, jours, aujourdhui, o) : null,
  }, { toujours: !!o.illisibles, aujourdhui: incomplet(aujourdhui), hier: incomplet(addDays(aujourdhui, -1)) });
  const graphique = Array.from({ length: JOURS_PERFORMANCE }, (_, i) => {
    const jour = addDays(aujourdhui, i + 1 - JOURS_PERFORMANCE), lu = jours.get(jour);
    // une source manque : un 0 compté sur les autres n'est pas mesuré
    return { jour, integres: lu ? (o.illisibles ? sansZero(lu.size) : lu.size) : null, premierCoup: (lu && juges.get(jour)) ?? null, duree: lu ? mediane(delais.get(jour) ?? []) : null };
  });
  return { chiffres, performance: { jours: graphique, record: chiffres.integres.record } };
}

export const chiffresDeLaSalle = (o: EntreesChiffres): ChiffresSalle => calculsDeLaSalle(o).chiffres;

/** Un fichier inchangé : le même tableau, ou la même clé (un fichier daté du futur est relu à chaque fois, salle-sources.ts). */
const memeLecture = (a: LectureSource, b: LectureSource) => a.evs === b.evs || (a.cle !== undefined && a.cle === b.cle);

/** Les calculs à la minute suivante, rien d'autre n'ayant changé : seule l'attente de relecture, sur 24 h glissantes, bouge. */
function aLaMinute({ chiffres, performance }: Calculs, o: EntreesChiffres, rangees: readonly LigneRangee[]): Calculs {
  const aujourdhui = toDay(o.maintenant), attenteRelecture = attenteDe(jusquA(rangees, aujourdhui), o.maintenant, o.seuils ?? SEUILS_DEFAUT);
  if (incompletDe(o)(addDays(aujourdhui, -1))) attenteRelecture.relectures = sansZero(attenteRelecture.relectures);
  return { chiffres: { ...chiffres, attenteRelecture }, performance };
}

/**
 * Les chiffres gardés d'une lecture à l'autre : recomptés seulement quand une source a changé (memeLecture ; une source qui devient illisible n'a plus de
 * lecture), une fournée, un nom ou l'heure (les seuils en dépendent, et le jour) ; à la minute, l'attente seule.
 */
export function suiviDesChiffres(): (o: EntreesChiffres) => Calculs {
  const ranger = suiviDesRangees();
  let minute = NaN, cle = '', lues: readonly LectureSource[] = [], gardes: Calculs | null = null, fournees: EntreesChiffres['fournees'];
  return (o) => {
    const m = Math.floor(o.maintenant.getTime() / MINUTE_MS), neuve = JSON.stringify([toDay(o.maintenant), o.maintenant.getHours(), o.illisibles, o.connus, [...(o.worktrees ?? [])], o.machines, o.seuils]);
    const pareil = neuve === cle && fournees === o.fournees && lues.length === o.lectures.length && lues.every((s, i) => memeLecture(s, o.lectures[i]!));
    if (gardes && pareil && m === minute) return gardes;
    const lignes = ranger((pareil ? lues : o.lectures).map((l) => l.evs), o);
    gardes = gardes && pareil ? aLaMinute(gardes, o, lignes) : calculsDeLaSalle(o, lignes);
    if (!pareil) lues = o.lectures;
    minute = m; cle = neuve; fournees = o.fournees;
    return gardes;
  };
}
