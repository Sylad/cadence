// L1298 (D-134) : les chiffres de la salle enrichie, comptés sur les lignes entières des sources déclarées (jusqu'à 14 jours, pas les 24 h du fil).
// Une fonction pure : des lignes et un instant. Une valeur est un nombre mesuré ou null ; 0 ne remplace jamais « non mesuré » (un jour sans aucune
// ligne, des machines éteintes, n'a pas « 0 intégré »). Les lignes d'heure seule (jour pas sûr) et les pannes ne mesurent rien.
import { conforme, nonConforme } from '../../scripts/revue-cle.mjs';
import { addDays, toDay, type Day } from '../dates.js';
import { SEUILS_DEFAUT, type SeuilsSalle } from './salle-config.js';
import { dedoublonner, estIntegration, estLance, estLivraison, estRevue, lotConnu, motDe, projetConnu } from './salle-evenements.js';
import type { LectureSource } from './salle-sources.js';
import type { ChiffresSalle, Evenement, MiseEnLigne } from './salle-types.js';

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
}

/** Une ligne datée : son instant et son jour local, calculés une fois. */
interface Ligne { e: Evenement; t: number; jour: Day }

const JOURS = 14;
const MINUTE_MS = 60_000;
const FENETRE_MS = 24 * 3600_000;

const unDixieme = (n: number) => Math.round(n * 10) / 10;

function mediane(valeurs: number[]): number | null {
  if (!valeurs.length) return null;
  const v = [...valeurs].sort((a, b) => a - b), m = v.length >> 1;
  return unDixieme(v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2);
}

/**
 * Le verdict d'une ligne REVUE, lu à sa place seulement : en tête du texte, après « (branche sha) : » quand le moteur l'écrit. true : conforme ;
 * false : non conforme ou indécis ; null : rien de lisible à cette place (le reste de la ligne n'est pas interprété).
 */
function verdictConforme(texte: string): boolean | null {
  const verdict = texte.replace(/^\(\S+ [0-9a-f]{7,40}\) ?:? ?/, ''); // une branche n'a pas d'espace, mais peut avoir des parenthèses : « feat(x) »
  if (conforme(verdict)) return true;
  return nonConforme(verdict) || /^ind[ée]cis/i.test(verdict) ? false : null;
}

const SHA = /^[0-9a-f]{7,40}$/;

/**
 * Le projet que nomme le champ lot (docs/salle.md : « projet:lot », le lot seul, ou vide) : ce qui précède « : » ; sans « : », le champ n'est un
 * projet que s'il est dans la liste des projets du dossier (ou un de leurs worktrees). Un lot seul n'en nomme aucun : null, rien n'est déduit.
 */
function projetDuLot(lot: string, o: EntreesChiffres): string | null {
  const i = lot.indexOf(':');
  if (i > 0) return lot.slice(0, i);
  const nom = projetConnu(lot, o.connus, o.worktrees);
  return o.connus.includes(nom) ? nom : null;
}

/**
 * Le projet d'une ligne et le sha qu'elle livre, lus chacun à sa place, jamais à l'aspect d'un mot (un sha tout en chiffres ou tout en lettres est
 * un sha ; le nom hexadécimal d'une machine, le sha d'un autre dépôt cité plus loin n'en sont pas) :
 * - le projet : celui que nomme le champ lot (projetDuLot) ; sinon le premier mot du texte (après une machine déclarée) s'il est un projet du
 *   dossier ; sinon null ;
 * - le sha : le champ « sha=<sha> » du texte ; sinon, sur une ligne sans lot, le mot qui suit le projet ; ailleurs null.
 */
function livraisonDe(e: Evenement, o: EntreesChiffres): { projet: string | null; sha: string | null } {
  const mots = e.texte.split(/\s+/), champ = mots.find((m) => m.startsWith('sha='))?.slice(4);
  const duLot = projetDuLot(e.lot, o), i = o.machines?.includes(mots[0]!) ? 1 : 0, nom = (mots[i] ?? '').replace(/:$/, '');
  const projet = duLot ?? (o.connus.includes(nom) ? nom : null);
  const sha = champ !== undefined ? champ : !e.lot && projet ? mots[i + 1] ?? '' : '';
  return { projet, sha: SHA.test(sha) ? sha.slice(0, 9) : null };
}

const mesure = (e: Evenement) => !e.panne && !e.heureSeule;

/** Les lignes qui comptent, chacune une fois, dans l'ordre du temps (à la même minute, l'ordre du journal), jusqu'à la fin d'aujourd'hui. */
function lignesComptees(evs: Evenement[], o: EntreesChiffres, aujourdhui: Day): Ligne[] {
  return dedoublonner(evs.filter(mesure).map((e) => (e.lot ? { ...e, lot: lotConnu(e.lot, o.connus, o.worktrees) } : e)))
    .map((e) => ({ e, t: Date.parse(e.heure), jour: toDay(new Date(e.heure)) }))
    .filter((l) => l.jour <= aujourdhui)
    .sort((a, b) => a.t - b.t);
}

/**
 * Le premier jour qu'une source donne en entier : null quand elle est lue depuis son début. Lue à partir de son milieu (plus de 1 Mio), elle a perdu
 * le début de son plus vieux jour ; sans une ligne datée, aucun jour n'est entier.
 */
function premierJourEntier(s: LectureSource): Day | null {
  if (!s.tronque) return null;
  const premiere = s.evs.filter(mesure).reduce((min, e) => Math.min(min, Date.parse(e.heure)), Infinity);
  return premiere === Infinity ? '9999-12-31' as Day : addDays(toDay(new Date(premiere)), 1);
}

/** Les sources avec leur premier jour entier, et les lignes de leurs seuls jours entiers : une source lue en partie ne retire rien aux autres. */
function joursEntiers(o: EntreesChiffres, aujourdhui: Day) {
  const sources = o.lectures.map((s) => ({ evs: s.evs, entier: premierJourEntier(s) }));
  const lignes = lignesComptees(sources.flatMap(({ evs, entier }) =>
    (entier === null ? evs : evs.filter((e) => toDay(new Date(e.heure)) >= entier))), o, aujourdhui);
  // une source lue en partie qui écrit des intégrations manque aux jours d'avant : ils ne sont pas mesurés, quoi qu'en disent les autres
  const coupes = sources.flatMap(({ evs, entier }) => (entier !== null && evs.some(estIntegration) ? [entier] : []));
  const premier = [...(lignes[0] ? [lignes[0].jour] : []), ...coupes].sort().at(-1) ?? null;
  /** Une source manque, ou n'a pas `jour` en entier : un 0 de ce jour n'est pas mesuré. */
  const incomplet = (jour: Day) => !!o.illisibles || sources.some(({ entier }) => entier !== null && entier > jour);
  return { lignes, premier, incomplet };
}

/** Les lots distincts intégrés, par jour ; un jour lu sans intégration a un ensemble vide, un jour sans ligne n'a pas d'entrée. */
function lotsParJour(lignes: Ligne[], depuis: Day | null): Map<Day, Set<string>> {
  const jours = new Map<Day, Set<string>>();
  for (const l of lignes) {
    if (depuis === null || l.jour < depuis) continue;
    const lots = jours.get(l.jour) ?? new Set<string>();
    jours.set(l.jour, lots);
    if (l.e.lot && estIntegration(l.e)) lots.add(l.e.lot);
  }
  return jours;
}

/** Le meilleur des 14 jours d'avant `aujourdhui` ; à égalité le plus récent ; null quand aucun n'a de ligne. */
function recordDe(jours: Map<Day, Set<string>>, aujourdhui: Day): { n: number; jour: Day } | null {
  let record: { n: number; jour: Day } | null = null;
  for (let i = JOURS; i >= 1; i--) {
    const jour = addDays(aujourdhui, -i), n = jours.get(jour)?.size;
    if (n !== undefined && n >= (record?.n ?? 0)) record = { n, jour };
  }
  return record;
}

/** Par lot du jour : sa première revue lue est-elle conforme ; un lot sans revue, ou dont le verdict ne se lit pas, n'entre pas dans `sur`. */
function premierCoupDe(lignes: Ligne[], lots: Set<string>, s: SeuilsSalle): ChiffresSalle['premierCoup'] {
  const premieres = new Map<string, boolean | null>();
  for (const l of lignes) if (estRevue(l.e) && lots.has(l.e.lot) && !premieres.has(l.e.lot)) premieres.set(l.e.lot, verdictConforme(l.e.texte));
  const lus = [...premieres.values()].filter((v) => v !== null), n = lus.filter(Boolean).length, sur = lus.length;
  return { n, sur, pourcent: sur ? unDixieme((100 * n) / sur) : null, rouge: sur >= s.premierCoupDes && 100 * n < s.premierCoup * sur,
    borne: { sousPourcent: s.premierCoup, desLots: s.premierCoupDes } };
}

/** Du premier LANCÉ lu de chaque lot à sa première intégration du jour ; un lot sans LANCÉ lu avant elle est hors du calcul. */
function delaiDe(lignes: Ligne[], duJour: Ligne[], lots: Set<string>, s: SeuilsSalle): ChiffresSalle['delai'] {
  const lances = new Map<string, number>(), fins = new Map<string, number>();
  for (const l of lignes) if (estLance(l.e) && lots.has(l.e.lot) && !lances.has(l.e.lot)) lances.set(l.e.lot, l.t);
  for (const l of duJour) if (estIntegration(l.e) && lots.has(l.e.lot) && !fins.has(l.e.lot)) fins.set(l.e.lot, l.t);
  const durees = [...fins].flatMap(([lot, fin]) => {
    const debut = lances.get(lot);
    return debut !== undefined && debut <= fin ? [(fin - debut) / MINUTE_MS] : [];
  });
  const minutes = mediane(durees);
  return { minutes, lots: durees.length, rouge: minutes !== null && minutes >= s.delai, borne: { desMinutes: s.delai } };
}

/** Les mots qui mettent un lot en revue (liste fermée, journal du moteur) ; « RÉPONDU » : la réponse du lead à la QUESTION d'un run avant sa revue. */
const MIS_EN_REVUE: readonly string[] = ['fini', 'a_revoir', 'répondu', 're-revue'];

/**
 * Les REVUE des 24 h glissantes, chacune depuis la dernière mise en revue de son lot (MIS_EN_REVUE) qu'aucune REVUE n'a encore servie : une mise en
 * revue sert une seule REVUE, un LANCÉ la retire (le lot est reparti), et elle peut dater d'avant les 24 h. Une REVUE sans elle est hors du calcul.
 */
function attenteDe(lignes: Ligne[], maintenant: Date, s: SeuilsSalle): ChiffresSalle['attenteRelecture'] {
  const mises = new Map<string, number>(), durees: number[] = [], debut = maintenant.getTime() - FENETRE_MS;
  let vues = 0;
  for (const l of lignes) {
    if (l.t >= debut) vues++;
    if (!l.e.lot) continue;
    if (MIS_EN_REVUE.includes(motDe(l.e.type))) mises.set(l.e.lot, l.t);
    else if (estLance(l.e)) mises.delete(l.e.lot);
    else if (estRevue(l.e)) {
      const mise = mises.get(l.e.lot);
      mises.delete(l.e.lot);
      if (mise !== undefined && l.t >= debut) durees.push((l.t - mise) / MINUTE_MS);
    }
  }
  const minutes = mediane(durees);
  return { minutes, relectures: vues ? durees.length : null, rouge: minutes !== null && minutes >= s.attente, borne: { desMinutes: s.attente } };
}

/** La dernière livraison du jour de chaque projet, la plus récente d'abord ; null quand des lignes LIVRÉ existent sans qu'aucune nomme un projet. */
function enLigneDe(livrees: Ligne[], o: EntreesChiffres): MiseEnLigne[] | null {
  const parProjet = new Map<string, MiseEnLigne>();
  for (const { e } of livrees) {
    const { projet, sha } = livraisonDe(e, o);
    if (projet) parProjet.set(projet, { projet, heure: e.heure, sha });
  }
  if (livrees.length && !parProjet.size) return null;
  return [...parProjet.values()].sort((a, b) => b.heure.localeCompare(a.heure) || a.projet.localeCompare(b.projet));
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
function etapesDe(duJour: Ligne[], integres: number | null, o: EntreesChiffres): ChiffresSalle['etapes'] {
  const revues = duJour.filter((l) => estRevue(l.e)), conformes = revues.filter((l) => verdictConforme(l.e.texte) === true).length;
  const livres = duJour.filter((l) => estLivraison(l.e)).map((l) => livraisonDe(l.e, o).projet);
  return { lances: duJour.filter((l) => estLance(l.e)).length, relus: revues.length, conformes, integres,
    misEnLigne: livres.includes(null) ? null : new Set(livres).size, renvois: revues.length - conformes };
}

const sansZero = <T>(v: T): T | null => (v === 0 ? null : v);

/** Une source manque ou n'est lue qu'en partie : un 0 compté sur les autres n'est pas mesuré, il devient null ; ce qu'elles ont compté reste. */
function sansFauxZero(c: ChiffresSalle, manque: { toujours: boolean; aujourdhui: boolean; hier: boolean }): ChiffresSalle {
  const r = { ...c };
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

/** Les chiffres de la salle à `maintenant` (docs/salle.md, « Figures ») ; le jour est le jour local. */
export function chiffresDeLaSalle(o: EntreesChiffres): ChiffresSalle {
  const s = o.seuils ?? SEUILS_DEFAUT, aujourdhui = toDay(o.maintenant), lues = lignesComptees(o.lectures.flatMap((x) => x.evs), o, aujourdhui);
  const { lignes, premier, incomplet } = joursEntiers(o, aujourdhui), jours = lotsParJour(lignes, premier), debut = addDays(aujourdhui, 1 - JOURS);
  const lots = jours.get(aujourdhui), n = lots?.size ?? null;
  const duJour = lots ? lignes.filter((l) => l.jour === aujourdhui) : [];
  return sansFauxZero({
    depuis: lues[0]?.e.heure ?? null,
    integres: integresDe(n, recordDe(jours, aujourdhui), o, s),
    premierCoup: lots ? premierCoupDe(lues, lots, s)
      : { n: null, sur: null, pourcent: null, rouge: false, borne: { sousPourcent: s.premierCoup, desLots: s.premierCoupDes } },
    delai: lots ? delaiDe(lues, duJour, lots, s) : { minutes: null, lots: null, rouge: false, borne: { desMinutes: s.delai } },
    attenteRelecture: attenteDe(lues, o.maintenant, s),
    etapes: lots ? etapesDe(duJour, n, o)
      : { lances: null, relus: null, conformes: null, integres: null, misEnLigne: null, renvois: null },
    parJour: Array.from({ length: JOURS }, (_, i) => ({ jour: addDays(debut, i), n: jours.get(addDays(debut, i))?.size ?? null })),
    parProjet: parProjetDe(jours, premier, debut, o),
    enLigne: lots ? enLigneDe(duJour.filter((l) => estLivraison(l.e)), o) : null,
  }, { toujours: !!o.illisibles, aujourdhui: incomplet(aujourdhui), hier: incomplet(addDays(aujourdhui, -1)) });
}

/** Un fichier inchangé : le même tableau, ou la même clé (un fichier daté du futur est relu à chaque fois, salle-sources.ts). */
const memeLecture = (a: LectureSource, b: LectureSource) => a.evs === b.evs || (a.cle !== undefined && a.cle === b.cle);

/**
 * Les chiffres gardés d'une lecture à l'autre : recomptés seulement quand une source a changé (memeLecture ; une source qui devient illisible n'a plus de
 * lecture) ou quand la minute a changé. Un worktree ou un projet neuf est donc pris en compte à la minute suivante.
 */
export function suiviDesChiffres(): (o: EntreesChiffres) => ChiffresSalle {
  let minute = NaN, lues: readonly LectureSource[] = [], gardes: ChiffresSalle | null = null;
  return (o) => {
    const m = Math.floor(o.maintenant.getTime() / MINUTE_MS);
    const pareil = m === minute && lues.length === o.lectures.length && lues.every((s, i) => memeLecture(s, o.lectures[i]!));
    if (gardes && pareil) return gardes;
    minute = m; lues = o.lectures;
    gardes = chiffresDeLaSalle(o);
    return gardes;
  };
}
