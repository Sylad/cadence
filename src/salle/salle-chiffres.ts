// L1298 (D-134) : les chiffres de la salle enrichie, comptés sur les lignes entières des sources déclarées (jusqu'à 14 jours, pas les 24 h du fil).
// Une fonction pure : des lignes et un instant. Une valeur est un nombre mesuré ou null ; 0 ne remplace jamais « non mesuré » (un jour sans aucune
// ligne, des machines éteintes, n'a pas « 0 intégré »). Les lignes d'heure seule (jour pas sûr) et les pannes ne mesurent rien.
import { conforme, nonConforme } from '../../scripts/revue-cle.mjs';
import { addDays, toDay, type Day } from '../dates.js';
import { SEUILS_DEFAUT, type SeuilsSalle } from './salle-config.js';
import { dedoublonner, estIntegration, estLance, estLivraison, estRevue, lotConnu, motDe } from './salle-evenements.js';
import type { LectureSource } from './salle-sources.js';
import type { ChiffresSalle, Evenement, MiseEnLigne } from './salle-types.js';

export interface EntreesChiffres {
  lectures: readonly LectureSource[];
  maintenant: Date;
  /** Les projets du dossier et leurs worktrees : une ligne d'un worktree compte pour son projet (lotConnu), comme au fil. */
  connus: readonly string[];
  worktrees?: ReadonlyMap<string, string>;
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
  const suite = texte.startsWith('(') ? texte.slice(texte.indexOf(')') + 1).trimStart() : `:${texte}`;
  const verdict = suite.startsWith(':') ? suite.slice(1).trimStart() : '';
  if (conforme(verdict)) return true;
  return nonConforme(verdict) || /^ind[ée]cis/i.test(verdict) ? false : null;
}

/** Le sha d'une livraison : le seul mot de la ligne qui a la forme d'un sha (7 à 40 caractères hexadécimaux, chiffres et lettres) ; aucun ou plusieurs : null. */
function shaDe(texte: string): string | null {
  const shas = texte.split(/[\s,;:.()«»]+/).filter((m) => /^[0-9a-f]{7,40}$/.test(m) && /\d/.test(m) && /[a-f]/.test(m));
  return shas.length === 1 ? shas[0]!.slice(0, 9) : null;
}

/** Le projet d'une ligne : celui de son lot ; sans lot, le premier mot du texte s'il est un projet du dossier (« LIVRÉ alpha 1a2b3c4 ») ; sinon null. */
function projetDe(e: Evenement, connus: readonly string[]): string | null {
  if (e.lot) return e.lot.split(':')[0]!;
  const mot = e.texte.split(/\s+/)[0]!;
  return connus.includes(mot) ? mot : null;
}

/** Les lignes qui comptent, chacune une fois, dans l'ordre du temps (à la même minute, l'ordre du journal), jusqu'à la fin d'aujourd'hui. */
function lignesComptees(o: EntreesChiffres, aujourdhui: Day): Ligne[] {
  const evs = o.lectures.flatMap((s) => s.evs).filter((e) => !e.panne && !e.heureSeule);
  return dedoublonner(evs.map((e) => (e.lot ? { ...e, lot: lotConnu(e.lot, o.connus, o.worktrees) } : e)))
    .map((e) => ({ e, t: Date.parse(e.heure), jour: toDay(new Date(e.heure)) }))
    .filter((l) => l.jour <= aujourdhui)
    .sort((a, b) => a.t - b.t);
}

/** Le premier jour lu en entier : une source lue à partir de son milieu (plus de 1 Mio) a perdu le début de son plus vieux jour. */
function premierJourEntier(lectures: readonly LectureSource[], lignes: Ligne[]): Day | null {
  let premier = lignes[0]?.jour ?? null;
  for (const s of lectures) {
    if (!s.tronque) continue;
    const heures = s.evs.filter((e) => !e.panne && !e.heureSeule).map((e) => Date.parse(e.heure));
    if (!heures.length) continue;
    const entier = addDays(toDay(new Date(heures.reduce((a, b) => Math.min(a, b)))), 1);
    if (premier === null || entier > premier) premier = entier;
  }
  return premier;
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

/** Sur 24 h glissantes : de la dernière ligne FINI du lot avant chaque REVUE à cette REVUE ; une REVUE sans FINI lu avant elle est hors du calcul. */
function attenteDe(lignes: Ligne[], maintenant: Date, s: SeuilsSalle): ChiffresSalle['attenteRelecture'] {
  const finis = new Map<string, number>(), durees: number[] = [], debut = maintenant.getTime() - FENETRE_MS;
  let vues = 0;
  for (const l of lignes) {
    if (l.t >= debut) vues++;
    if (motDe(l.e.type) === 'fini') finis.set(l.e.lot, l.t);
    const fini = finis.get(l.e.lot);
    if (estRevue(l.e) && l.e.lot && l.t >= debut && fini !== undefined) durees.push((l.t - fini) / MINUTE_MS);
  }
  const minutes = mediane(durees);
  return { minutes, relectures: vues ? durees.length : null, rouge: minutes !== null && minutes >= s.attente, borne: { desMinutes: s.attente } };
}

/** La dernière livraison du jour de chaque projet, la plus récente d'abord ; null quand des lignes LIVRÉ existent sans qu'aucune nomme un projet. */
function enLigneDe(duJour: Ligne[], connus: readonly string[]): MiseEnLigne[] | null {
  const livrees = duJour.filter((l) => estLivraison(l.e)), parProjet = new Map<string, MiseEnLigne>();
  for (const { e } of livrees) {
    const projet = projetDe(e, connus);
    if (projet) parProjet.set(projet, { projet, heure: e.heure, sha: shaDe(e.texte) });
  }
  if (livrees.length && !parProjet.size) return null;
  return [...parProjet.values()].sort((a, b) => b.heure.localeCompare(a.heure) || a.projet.localeCompare(b.projet));
}

/** Les lots distincts intégrés sur les 14 jours de `parJour`, par projet, du plus grand nombre au plus petit. */
function parProjetDe(jours: Map<Day, Set<string>>, premier: Day | null, debut: Day): ChiffresSalle['parProjet'] {
  if (premier === null || ![...jours.keys()].some((j) => j >= debut)) return { depuis: null, projets: null };
  const lots = new Set([...jours].flatMap(([j, l]) => (j >= debut ? [...l] : []))), n = new Map<string, number>();
  for (const lot of lots) { const p = lot.split(':')[0]!; n.set(p, (n.get(p) ?? 0) + 1); }
  return { depuis: premier > debut ? premier : debut,
    projets: [...n].map(([projet, k]) => ({ projet, n: k })).sort((a, b) => b.n - a.n || a.projet.localeCompare(b.projet)) };
}

/** Combien de lots intégrés aujourd'hui (null : aucune ligne), et le record ; rouge à partir de l'heure des seuils seulement. */
function integresDe(n: number | null, record: { n: number; jour: Day } | null, heure: number, s: SeuilsSalle): ChiffresSalle['integres'] {
  const rouge = n !== null && record !== null && heure >= s.integresDes && 100 * n < s.integres * record.n;
  return { n, record, rouge, borne: { sousPourcentDuRecord: s.integres, desHeure: s.integresDes } };
}

/** Les étapes d'un jour qui a des lignes. */
function etapesDe(duJour: Ligne[], integres: number | null, enLigne: MiseEnLigne[] | null): ChiffresSalle['etapes'] {
  const revues = duJour.filter((l) => estRevue(l.e)), conformes = revues.filter((l) => verdictConforme(l.e.texte) === true).length;
  return { lances: duJour.filter((l) => estLance(l.e)).length, relus: revues.length, conformes, integres, misEnLigne: enLigne?.length ?? null,
    renvois: revues.length - conformes };
}

/** Les chiffres de la salle à `maintenant` (docs/salle.md, « Figures ») ; le jour est le jour local. */
export function chiffresDeLaSalle(o: EntreesChiffres): ChiffresSalle {
  const s = o.seuils ?? SEUILS_DEFAUT, aujourdhui = toDay(o.maintenant), lignes = lignesComptees(o, aujourdhui);
  const premier = premierJourEntier(o.lectures, lignes), jours = lotsParJour(lignes, premier), debut = addDays(aujourdhui, 1 - JOURS);
  const lots = jours.get(aujourdhui), n = lots?.size ?? null;
  const duJour = lots ? lignes.filter((l) => l.jour === aujourdhui) : [];
  const enLigne = lots ? enLigneDe(duJour, o.connus) : null;
  return {
    depuis: lignes[0]?.e.heure ?? null,
    integres: integresDe(n, recordDe(jours, aujourdhui), o.maintenant.getHours(), s),
    premierCoup: lots ? premierCoupDe(lignes, lots, s)
      : { n: null, sur: null, pourcent: null, rouge: false, borne: { sousPourcent: s.premierCoup, desLots: s.premierCoupDes } },
    delai: lots ? delaiDe(lignes, duJour, lots, s) : { minutes: null, lots: null, rouge: false, borne: { desMinutes: s.delai } },
    attenteRelecture: attenteDe(lignes, o.maintenant, s),
    etapes: lots ? etapesDe(duJour, n, enLigne)
      : { lances: null, relus: null, conformes: null, integres: null, misEnLigne: null, renvois: null },
    parJour: Array.from({ length: JOURS }, (_, i) => ({ jour: addDays(debut, i), n: jours.get(addDays(debut, i))?.size ?? null })),
    parProjet: parProjetDe(jours, premier, debut),
    enLigne,
  };
}

/**
 * Les chiffres gardés d'une lecture à l'autre : recomptés seulement quand une source a changé (salle-sources.ts rend le même tableau pour un fichier
 * inchangé) ou quand la minute a changé. Un worktree ou un projet neuf est donc pris en compte à la minute suivante.
 */
export function suiviDesChiffres(): (o: EntreesChiffres) => ChiffresSalle {
  let minute = NaN, lues: readonly LectureSource[] = [], gardes: ChiffresSalle | null = null;
  return (o) => {
    const m = Math.floor(o.maintenant.getTime() / MINUTE_MS);
    const pareil = m === minute && lues.length === o.lectures.length && lues.every((s, i) => s.evs === o.lectures[i]!.evs);
    if (gardes && pareil) return gardes;
    minute = m; lues = o.lectures;
    gardes = chiffresDeLaSalle(o);
    return gardes;
  };
}
