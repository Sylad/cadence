// L1347 : où est chaque lot (docs/salle.md, « Places »). `placeDuLot` est seule à décider : les colonnes, les totaux, la phrase et « À regarder » en
// viennent toutes. Des fonctions pures : des machines lues, des lignes, le plan, le complément et un instant.
import { toDay } from '../dates.js';
import { cleRun } from './salle-evenements.js';
import { depuisQuand, derniereSuite, refuseAu, relecteurDe, type Journal, type JournalDuLot } from './salle-lignes.js';
import { compte, dureeDite, heureDite, heuresDites, raisonCourte, titreCourt } from './salle-textes.js';
import { estQuestion } from './salle-tranche.js';
import type {
  AFaire, ColonneLot, ColonneTravail, DonneesComplement, MachineSalle, Moyennes, PlaceLot, RegleLot, RiviereSalle, RunSalle, SigneLot, TotauxLots,
} from './salle-types.js';

const MINUTE_MS = 60_000, HEURE_MS = 3600_000;
/** Une machine est muette après 30 s d'erreur, soit trois lectures manquées : une seule ne rougit pas l'écran. */
const MUETTE_MS = 30_000;
/** Un run arrêté en route est rendu 72 h (salle-local.ts lit la même borne) ; un lot laissé au lead n'est plus montré au-delà de son âge. */
export const ARRETE_MS = 72 * HEURE_MS;
const AGE_LONG_MS = 72 * HEURE_MS, AGE_MS = 24 * HEURE_MS;
const LENT = { fois: 2, mesures: 10, minutes: 15 };
const RAISON_DE_CARTE = 24;

export const estMuette = (m: MachineSalle, maintenant: Date): boolean =>
  !!m.erreur && !!m.erreurDepuis && maintenant.getTime() - Date.parse(m.erreurDepuis) >= MUETTE_MS;
/** Une machine dont les runs ne sont plus ceux de maintenant. */
export const horsLecture = (m: MachineSalle, maintenant: Date): boolean => !!m.figeDepuis || estMuette(m, maintenant);

/** L'étape d'un run, rangée dans une colonne ; toute étape inconnue est du code. */
const COLONNE_D_ETAPE: Record<string, ColonneTravail> = { Porte: 'tests', 'Intégré': 'tests', Revue: 'relecture', QA: 'relecture' };
export const colonneDe = (etape: string): ColonneTravail => COLONNE_D_ETAPE[etape] ?? 'code';

/** Le début du séjour en cours dans la colonne de l'étape courante : deux étapes d'une même colonne qui se suivent sont un seul séjour. */
function debutDuSejour(r: RunSalle): string {
  const passages = r.passages?.length ? r.passages : r.etapes.flatMap((e) => (e.debut && !e.source ? [{ nom: e.nom, debut: e.debut }] : []));
  const ici = colonneDe(r.etape);
  let debut: string | undefined;
  for (const p of [...passages].reverse()) {
    if (colonneDe(p.nom) === ici) debut = p.debut;
    else if (debut) break;
  }
  return debut ?? r.debut;
}

/** L'heure où un run s'est arrêté d'avancer : sa question, sa fin, sinon son dernier signe de vie. */
const arretDuRun = (r: RunSalle): string => r.posee ?? r.fin ?? r.dernier;

/**
 * Le run tient-il encore son lot. Arrêté, tranché ou fini, non. Bloqué ou en attente, il cède à une ligne écrite après son arrêt qui dit la suite ; en
 * vol sur une machine qu'on ne lit plus, à une ligne écrite après sa dernière lecture. La même minute ne dit pas qui précède : il reste.
 */
function estVivant(r: RunSalle, m: MachineSalle, j: JournalDuLot | undefined, maintenant: Date): boolean {
  if (r.statut === 'fini' || r.arrete || r.tranche) return false;
  const suite = derniereSuite(j);
  if (r.statut !== 'vol') return suite <= Date.parse(arretDuRun(r));
  return !horsLecture(m, maintenant) || suite <= Date.parse(m.lu ?? '');
}

/** Ce qu'il faut savoir d'un lot pour le placer. */
export interface DonneesDuLot {
  cle: string;
  maintenant: Date;
  /** Le run du lot (le dernier lancé, toutes machines confondues) et sa machine. */
  run?: RunSalle;
  machine?: MachineSalle;
  journal?: JournalDuLot;
  /** Au moins une source est déclarée : elle seule dit alors les intégrations. */
  avecSources: boolean;
  dansLaFile: boolean;
  /** Le lot est-il au plan de son projet, et dans quel état ; plan illisible ou lot absent : l'âge seul décide. */
  auPlan: boolean;
  statutPlan?: string;
  titre?: string;
  /** null : personne ne les a calculées ; ni barre, ni lot « lent ». */
  moyennes: Moyennes | null;
}

/** La place d'un lot, avant ses noms et son signe. */
type Place = Pick<PlaceLot, 'colonne' | 'actif' | 'depuis' | 'jusqua' | 'note'> & { regle: RegleLot };

const refusDits = (j: JournalDuLot | undefined): string => (j?.refus ? `${j.refus} refus` : '');

const REGLE_DU_RUN: Record<ColonneTravail, RegleLot> = { code: '1', correction: '2', tests: '3', relecture: '4' };
const noteDeRelecture = (etape: ColonneTravail, modele: string | undefined) => (etape === 'relecture' && modele ? `par ${modele}` : undefined);

/** Règles 1 à 4 : un run vivant, selon son étape. */
function placeDuRun(r: RunSalle, m: MachineSalle, j: JournalDuLot | undefined, maintenant: Date): Place {
  const etape = colonneDe(r.etape), refuse = etape === 'code' && refuseAu(j, Date.parse(r.debut)), enVol = r.statut === 'vol', hors = horsLecture(m, maintenant);
  const jusqua = !enVol ? arretDuRun(r) : hors ? m.lu : undefined, ici = refuse ? 'correction' : etape;
  const note = refuse ? refusDits(j) || 'en cours' : noteDeRelecture(etape, r.modele);
  return { regle: REGLE_DU_RUN[ici], colonne: ici, actif: enVol && !hors, depuis: debutDuSejour(r), ...(jusqua ? { jusqua } : {}), ...(note ? { note } : {}) };
}

const LONGUES: readonly RegleLot[] = ['7a', '9c'];
const COLONNE_DE_LIGNE: Partial<Record<RegleLot, ColonneLot>> = { 6: 'relecture', '7a': 'entree', '7b': 'entree', '8a': 'correction', '8b': 'correction',
  '9a': 'relecture', '9b': 'relecture', '9c': 'relecture' };

function noteDeLigne(regle: RegleLot, j: JournalDuLot): string | undefined {
  if (regle === '6') { const nom = relecteurDe(j.parlantes.at(-1)!.e); return nom && `par ${nom}`; }
  if (regle === '8b') return [refusDits(j), 'en file'].filter(Boolean).join(', ');
  return { '7a': 'ratée', '7b': 'conforme', '8a': refusDits(j) || 'en cours', '9a': 'relu sans verdict', '9b': 'attend un relecteur', '9c': 'question' }[regle as string];
}

/** Un nom tout en majuscules sans chiffre (« alpha:VERSION ») n'est pas celui d'un lot, sauf au plan. */
function nomDeTravail(cle: string): boolean {
  const nom = cle.slice(cle.indexOf(':') + 1);
  return !/\d/.test(nom) && /\p{Lu}/u.test(nom) && nom === nom.toUpperCase();
}

/** Règles 5 à 9 : ce que dit la dernière ligne parlante du lot, tant qu'elle n'est pas trop vieille et que son plan ne l'a pas clos. */
function placeDesLignes(d: DonneesDuLot, j: JournalDuLot): Place | null {
  const fin = j.parlantes.at(-1);
  if (!fin || fin.sens === 'lance') return null;
  if (fin.sens !== '6' && !d.auPlan && nomDeTravail(d.cle)) return null;
  if (fin.sens === '5') {
    return toDay(new Date(j.integre!)) === toDay(d.maintenant) ? { regle: '5', colonne: 'integres', actif: false, depuis: j.integre! } : null;
  }
  if (d.maintenant.getTime() - fin.t >= (LONGUES.includes(fin.sens) ? AGE_LONG_MS : AGE_MS)) return null;
  if (d.statutPlan === 'done' || d.statutPlan === 'dropped') return null;
  const note = noteDeLigne(fin.sens, j);
  return { regle: fin.sens, colonne: COLONNE_DE_LIGNE[fin.sens]!, actif: fin.sens === '6' || fin.sens === '8a', depuis: depuisQuand(j).heure,
    ...(note ? { note } : {}) };
}

/** Règle 5 sans aucune source : un run intégré aujourd'hui sur la branche principale. */
const integreSansSource = (d: DonneesDuLot): boolean => !d.avecSources && d.run?.statut === 'fini' && !!d.run.integre && d.run.principale === true
  && !!d.run.fin && toDay(new Date(d.run.fin)) === toDay(d.maintenant);

/** La première règle vraie, dans l'ordre de docs/salle.md ; null : aucune colonne. */
function regleDe(d: DonneesDuLot): Place | null {
  if (d.run && d.machine && estVivant(d.run, d.machine, d.journal, d.maintenant)) return placeDuRun(d.run, d.machine, d.journal, d.maintenant);
  if (integreSansSource(d)) return { regle: '5', colonne: 'integres', actif: false, depuis: d.run!.fin! };
  const ligne = d.journal ? placeDesLignes(d, d.journal) : null;
  if (ligne) return ligne;
  return d.dansLaFile ? { regle: '10', colonne: 'afaire', actif: false, depuis: d.maintenant.toISOString() } : null;
}

const MESUREES: readonly string[] = ['code', 'tests', 'relecture', 'correction'];

/** De combien de fois la moyenne de son étape un lot actif la dépasse ; 0 : il n'est pas lent, ou on ne sait pas. */
function retardDe(p: Place, moyennes: Moyennes | null, maintenant: Date): number {
  const m = p.actif && MESUREES.includes(p.colonne) ? moyennes?.[p.colonne as ColonneTravail] : null;
  const minutes = (maintenant.getTime() - Date.parse(p.depuis)) / MINUTE_MS;
  if (!m || m.mesures < LENT.mesures || minutes < LENT.minutes || minutes < LENT.fois * m.minutes) return 0;
  return Math.floor(minutes / m.minutes);
}

/** Le signe d'une carte et sa note, le premier vrai ; « en trop » et « hors lot » se posent avec la machine entière (lotsDeLaSalle). */
function signeDe(p: Place, d: DonneesDuLot): { signe: SigneLot; note: string } | null {
  const r = ['1', '2', '3', '4'].includes(p.regle) ? d.run! : null;
  if (r && horsLecture(d.machine!, d.maintenant)) return { signe: 'lu', note: `lu à ${heureDite(d.machine!.lu ?? r.dernier)}` };
  if (r?.statut === 'bloque') return { signe: 'bloque', note: 'bloqué' };
  if (p.regle === '9c' || (r && estQuestion(r))) return { signe: 'question', note: 'question' };
  if (r?.statut === 'attend') return { signe: 'attente', note: heuresDites(raisonCourte(r.raison, [r.projet, r.machine])).slice(0, RAISON_DE_CARTE).trimEnd() };
  if (p.regle === '7a') return { signe: 'ratee', note: 'ratée' };
  const fois = retardDe(p, d.moyennes, d.maintenant);
  return fois ? { signe: 'lent', note: `${fois} fois plus` } : null;
}

const projetDe = (cle: string) => cle.slice(0, cle.indexOf(':')), lotDe = (cle: string) => cle.slice(cle.indexOf(':') + 1);

/** P1 : la place d'un lot : sa colonne, sa règle, depuis quand, son signe et sa note ; null : il n'est nulle part. */
export function placeDuLot(d: DonneesDuLot): PlaceLot | null {
  const p = regleDe(d);
  if (!p) return null;
  const nom = lotDe(d.cle), titre = d.titre ?? '', j = d.journal;
  return { cle: d.cle, projet: projetDe(d.cle), lot: nom.startsWith('#') ? 'sans lot' : nom, titre, titreCourt: titreCourt(titre), ...p,
    ...(['1', '2', '3', '4'].includes(p.regle) ? { machine: d.machine!.nom } : {}), ...signeDe(p, d),
    ...(j?.refus ? { refus: j.refus } : {}), ...(j?.defauts === undefined ? {} : { defauts: j.defauts }) };
}

export interface EntreesLots {
  maintenant: Date;
  machines: readonly MachineSalle[];
  journal: Journal;
  avecSources: boolean;
  /** Le complément, null quand il n'y en a pas ou qu'il est périmé. */
  complement: DonneesComplement | null;
  /** Ce que le plan d'un projet dit d'un lot ; undefined : plan illisible, ou lot absent. */
  plan: (projet: string, lot: string) => { title?: string; public?: string; status?: string } | undefined;
  moyennes: Moyennes | null;
}

export interface LotsSalle {
  lots: PlaceLot[];
  totaux: TotauxLots;
  rivieres: RiviereSalle[];
  afaire: AFaire;
  /** Les runs arrêtés en route que rien n'a repris : aucune colonne, une entrée de « À regarder ». */
  arretes: RunSalle[];
  /** Le run de chaque carte placée par un run. */
  runs: ReadonlyMap<string, RunSalle>;
}

interface RunLu { r: RunSalle; m: MachineSalle }
const cleDuRun = (r: RunSalle): string => `${r.projet}:${r.lot ?? `#${r.id}`}`;
const plusTard = (a: RunSalle, b: RunSalle): boolean => a.debut > b.debut || (a.debut === b.debut && a.id > b.id);

/** Le run de chaque lot : le dernier lancé, toutes machines confondues, un même run lu deux fois une seule fois ; un run relancé ne compte pas. */
function runsDesLots(machines: readonly MachineSalle[]): Map<string, RunLu> {
  const runs = new Map<string, RunLu>(), vus = new Set<string>();
  for (const m of machines) {
    for (const r of m.runs) {
      const id = cleRun(r);
      if (r.relance || vus.has(id)) continue;
      vus.add(id);
      const cle = cleDuRun(r), avant = runs.get(cle);
      if (!avant || plusTard(r, avant.r)) runs.set(cle, { r, m });
    }
  }
  return runs;
}

/** Les lots que portent les fournées, chacun avec la dernière qui le porte. */
function portesDe(runs: ReadonlyMap<string, RunLu>): Map<string, { porteur: string; r: RunSalle }> {
  const portes = new Map<string, { porteur: string; r: RunSalle }>();
  for (const [porteur, { r }] of runs) {
    for (const lot of r.lots ?? []) {
      const cle = `${r.projet}:${lot}`, avant = portes.get(cle);
      if (cle !== porteur && (!avant || plusTard(r, avant.r))) portes.set(cle, { porteur, r });
    }
  }
  return portes;
}

/** La file du complément (`file`, sinon `suivre`), chaque lot avec sa clé ; un lot que rien ne nomme garde son titre. */
function fileDe(c: DonneesComplement | null): AFaire['lots'] {
  return (c?.file ? c.file.lots ?? [] : c?.suivre ?? []).map((l): AFaire['lots'][number] => {
    const lot = l.lot ?? '', prefixe = 'projet' in l && l.projet ? `${l.projet}:` : '', cle = lot.startsWith(prefixe) ? lot : prefixe + lot, entiere = !!lot && cle.indexOf(':') > 0;
    return { cle: entiere ? cle : '', projet: entiere ? projetDe(cle) : '', lot: entiere ? lotDe(cle) : lot, titre: l.titre ?? '' };
  });
}

/** P11 : « À faire » : la file sans les lots déjà placés ; sans `file`, les prochains connus et le reste. Un total que personne ne donne est null. */
function aFaire(c: DonneesComplement | null, file: AFaire['lots'], places: ReadonlySet<string>): AFaire {
  const lots = file.filter((l) => !places.has(l.cle)), n = c?.file ? c.file.n : c?.reste;
  const total = n === undefined ? null : c?.file ? Math.max(0, n - (file.length - lots.length)) : n + lots.length;
  return { n: total, lots, entiere: !!c?.file };
}

const poids = (l: PlaceLot): number => (l.signe === 'horslot' ? 0 : l.lots?.length ?? 1);
const somme = (lots: readonly PlaceLot[]): number => lots.reduce((n, l) => n + poids(l), 0);

/** Les cartes des travaux hors lot : dans la colonne qu'ils nomment ; un travail qui n'en nomme pas n'a pas de carte, ses places restent tenues. */
const cartesHorsLot = (c: DonneesComplement | null): PlaceLot[] => (c?.travaux ?? []).flatMap((t, i): PlaceLot[] => (t.colonne
  ? [{ cle: `travail:${i}:${t.nom ?? ''}`, projet: '', lot: t.nom ?? 'travail', titre: t.detail ?? '', titreCourt: titreCourt(t.detail ?? ''), colonne: t.colonne,
    actif: true, depuis: t.debut ?? '', signe: 'horslot', note: 'hors lot', ...(t.machine ? { machine: t.machine } : {}), ...(t.detail ? { detail: t.detail } : {}),
    ...(t.places === undefined ? {} : { places: t.places }) }] : []));

/** Les runs lancés en dernier au-delà des places de leur machine sont en trop ; places inconnues ou à 0 : aucun. */
function marquerEnTrop(cartes: readonly PlaceLot[], places: number | null, runs: ReadonlyMap<string, RunSalle>): void {
  if (!places) return;
  const enVol = cartes.filter((l) => runs.get(l.cle)?.statut === 'vol').sort((a, b) => (plusTard(runs.get(a.cle)!, runs.get(b.cle)!) ? 1 : -1));
  for (const l of enVol.slice(places)) Object.assign(l, { enTrop: true }, l.signe ? {} : { signe: 'entrop', note: 'en trop' });
}

/** Le groupe d'une carte dans sa rivière : bloquée ; question ou lente ; en vol ; en attente ; en trop. */
function groupeDe(l: PlaceLot, r: RunSalle | undefined): number {
  if (r?.statut === 'bloque') return 0;
  if (l.signe === 'lent' || (r && estQuestion(r))) return 1;
  if (r?.statut === 'attend') return 3;
  return l.enTrop ? 4 : 2;
}
const enUtc = (h: string): boolean => h.length === 24 && h.endsWith('Z');
/**
 * L'ordre de deux heures, en instants : un complément écrit les siennes avec leur décalage horaire. Sans heure : d'abord. Deux heures UTC du même
 * format se comparent telles quelles : les lots sont triés toutes les 2 s, et lire chaque date à chaque comparaison se voyait dans la mesure.
 */
export function ecart(a = '', b = ''): number {
  if (a === b) return 0;
  if (enUtc(a) && enUtc(b)) return a < b ? -1 : 1;
  return (Date.parse(a) || 0) - (Date.parse(b) || 0);
}
const parAnciennete = (a: PlaceLot, b: PlaceLot): number => ecart(a.depuis, b.depuis) || a.cle.localeCompare(b.cle);

/** « 4 lots, 3 places », « 2 lots, fermée », « 4 lots », ou « lots inconnus » d'une machine dont on n'a rien lu. */
function texteDeRiviere(lots: number, places: number | null, inconnus: boolean): string {
  if (inconnus) return 'lots inconnus';
  return places === null ? compte(lots, 'lot') : `${compte(lots, 'lot')}, ${places ? compte(places, 'place') : 'fermée'}`;
}

type MachineDuComplement = NonNullable<DonneesComplement['machines']>[string];
const complementDe = (c: DonneesComplement | null, machine: string): MachineDuComplement =>
  (Object.hasOwn(c?.machines ?? {}, machine) ? c!.machines![machine]! : {});
/** Les places que les travaux hors lot tiennent sur une machine. */
const placesHorsLot = (c: DonneesComplement | null, machine: string): number =>
  (c?.travaux ?? []).reduce((n, t) => n + (t.machine === machine ? t.places ?? 0 : 0), 0);
/** Depuis quand une machine ne répond plus, ou rend toujours la même lecture. */
const sansLecture = (m: MachineSalle, muette: boolean): Pick<RiviereSalle, 'muette' | 'figee'> =>
  (muette ? { muette: m.erreurDepuis! } : m.figeDepuis ? { figee: m.figeDepuis } : {});

/** La rivière d'une machine : marque ses cartes en trop, leur donne leur rang, et compte ses places. */
function riviereDe(m: MachineSalle, cartes: PlaceLot[], o: EntreesLots, runs: ReadonlyMap<string, RunSalle>): RiviereSalle {
  const muette = estMuette(m, o.maintenant), c = complementDe(o.complement, m.nom), { prises, temperature, ecartee } = c;
  const places = muette ? null : c.places ?? m.creneaux ?? null, lots = somme(cartes);
  const tenues = cartes.filter((l) => runs.get(l.cle)?.statut === 'vol').length + placesHorsLot(o.complement, m.nom), toutes = Math.max(tenues, prises ?? 0);
  marquerEnTrop(cartes, places, runs);
  cartes.sort((a, b) => groupeDe(a, runs.get(a.cle)) - groupeDe(b, runs.get(b.cle)) || parAnciennete(a, b)).forEach((l, i) => { l.rang = i + 1; });
  const surveillee = !!places && !muette && !m.figeDepuis && !m.enLecture;
  return { machine: m.nom, lots, places, tenues, libres: surveillee ? Math.max(0, places - toutes) : null,
    texte: texteDeRiviere(lots, places, !lots && (muette || !m.lu)), depasse: !!places && toutes > places, ...sansLecture(m, muette),
    ...(prises === undefined ? {} : { prises }), ...(temperature === undefined ? {} : { temperature }), ...(ecartee ? { ecartee } : {}) };
}

const COLONNES: readonly ColonneLot[] = ['code', 'tests', 'relecture', 'correction', 'entree', 'integres'];

/** L'ordre des cartes : par colonne ; dans une colonne de machines, le rang de la rivière ; ailleurs ce qui presse, puis le plus ancien. */
function trier(lots: PlaceLot[], machines: readonly MachineSalle[]): PlaceLot[] {
  const rangMachine = new Map(machines.map((m, i) => [m.nom, i]));
  const urgence = (l: PlaceLot) => (l.signe === 'ratee' || l.signe === 'bloque' ? 0 : l.actif ? 1 : 2);
  const dans = (a: PlaceLot, b: PlaceLot): number => {
    if (a.colonne === 'integres') return parAnciennete(b, a);
    if (a.colonne !== 'code' && a.colonne !== 'tests') return urgence(a) - urgence(b) || parAnciennete(a, b);
    return (rangMachine.get(a.machine ?? '') ?? machines.length) - (rangMachine.get(b.machine ?? '') ?? machines.length) || (a.rang ?? 0) - (b.rang ?? 0);
  };
  return lots.sort((a, b) => COLONNES.indexOf(a.colonne) - COLONNES.indexOf(b.colonne) || dans(a, b));
}

function totauxDe(lots: readonly PlaceLot[], rivieres: readonly RiviereSalle[]): TotauxLots {
  const de = (c: ColonneLot, test: (l: PlaceLot) => boolean = () => true) => somme(lots.filter((l) => l.colonne === c && test(l)));
  const connues = rivieres.flatMap((r) => (r.places === null ? [] : [r.places])), places = connues.length ? connues.reduce((a, b) => a + b, 0) : null;
  const n = rivieres.reduce((s, r) => s + r.lots, 0), enFile = de('correction', (l) => l.regle === '8b');
  return { code: de('code'), tests: de('tests'), relecture: de('relecture'), correction: { n: de('correction'), enCours: de('correction') - enFile, enFile },
    entree: { n: de('entree'), ratees: de('entree', (l) => l.regle === '7a') }, integres: de('integres'),
    machines: { lots: n, places, texte: compte(n, 'lot') + (places === null ? '' : `, ${compte(places, 'place')}`) } };
}

/** L'heure de la dernière ligne parlante d'un lot ; aucune : -Infinity. */
const derniereParole = (j: JournalDuLot | undefined): number => j?.parlantes.at(-1)?.t ?? -Infinity;

/** Les lots d'un journal que ses lignes pouvaient encore placer à l'instant `de` : plus tard, il n'y en a que moins. */
const plausibles = new WeakMap<Journal, { de: number; lots: [string, JournalDuLot][] }>();
/**
 * Les lots que leurs lignes peuvent placer : ni ceux dont la dernière passe la plus longue des bornes, ni ceux intégrés un autre jour. Un journal de
 * 30 jours en a des milliers d'autres, qu'il ne faut pas chercher au plan à chaque composition (2 s).
 */
function lotsRecents(journal: Journal, maintenant: Date): string[] {
  const t = maintenant.getTime(), minuit = new Date(t).setHours(0, 0, 0, 0), avant = plausibles.get(journal);
  const lots = (avant && t >= avant.de ? avant.lots : [...journal.lots])
    .filter(([, j]) => t - derniereParole(j) < AGE_LONG_MS && !(j.parlantes.at(-1)!.sens === '5' && Date.parse(j.integre!) < minuit));
  plausibles.set(journal, { de: t, lots });
  return lots.map(([cle]) => cle);
}

/** Un run arrêté en route que rien n'a repris : ni ligne ni run postérieurs, ni la file, depuis moins de 72 h. */
function arreteSeul(r: RunSalle, j: JournalDuLot | undefined, dansLaFile: boolean, maintenant: Date): boolean {
  return !!r.arrete && !r.tranche && !dansLaFile && maintenant.getTime() - Date.parse(r.dernier) < ARRETE_MS
    && derniereParole(j) <= Date.parse(r.fin ?? r.dernier);
}

/** Ce que le plan dit d'un lot ; son titre, à défaut, est la demande de son run. */
const duPlan = (plan: ReturnType<EntreesLots['plan']>, demande = ''): Pick<DonneesDuLot, 'auPlan' | 'statutPlan' | 'titre'> =>
  ({ auPlan: !!plan, statutPlan: plan?.status, titre: plan?.public ?? plan?.title ?? demande });

/** P1 : tous les lots de la salle à leur place, leurs totaux, et la rivière de chaque machine. */
export function lotsDeLaSalle(o: EntreesLots): LotsSalle {
  const lus = runsDesLots(o.machines), portes = portesDe(lus), file = fileDe(o.complement);
  const dansLaFile = new Set(file.flatMap((l) => (l.cle ? [l.cle] : []))), places = new Map<string, PlaceLot>();
  const journalDe = (cle: string) => o.journal.lots.get(cle);
  /** Un lot porté par une fournée n'a pas sa place à lui, sauf une ligne ou un run à lui, postérieurs au lancement de la fournée. */
  const absorbe = (cle: string): boolean => {
    const p = portes.get(cle);
    return !!p && !(lus.has(cle) && plusTard(lus.get(cle)!.r, p.r)) && derniereParole(journalDe(cle)) <= Date.parse(p.r.debut);
  };
  const placer = (cle: string): void => {
    const lu = lus.get(cle), porte = absorbe(cle), plan = lu && !lu.r.lot ? undefined : o.plan(projetDe(cle), lotDe(cle));
    const p = placeDuLot({ cle, maintenant: o.maintenant, avecSources: o.avecSources, dansLaFile: dansLaFile.has(cle), moyennes: o.moyennes,
      ...duPlan(plan, lu?.r.demande), ...(lu && !porte ? { run: lu.r, machine: lu.m } : {}), ...(porte ? {} : { journal: journalDe(cle) }) });
    if (p) places.set(cle, p);
  };
  for (const cle of new Set([...lus.keys(), ...lotsRecents(o.journal, o.maintenant), ...dansLaFile])) placer(cle);
  for (const [cle, l] of places) {
    const r = lus.get(cle)?.r, autres = (r?.lots ?? []).filter((x) => x !== r!.lot);
    const siens = autres.filter((x) => portes.get(`${r!.projet}:${x}`)?.porteur === cle && absorbe(`${r!.projet}:${x}`));
    if (l.colonne === 'afaire' || !siens.length) continue;
    Object.assign(l, { lot: `${l.lot} + ${siens.length}`, lots: [r!.lot!, ...siens] });
    for (const x of siens) places.delete(`${r!.projet}:${x}`); // porté : il est à la place du porteur, même quand la file le nomme encore
  }
  const lots = [...places.values()].filter((l) => l.colonne !== 'afaire').concat(cartesHorsLot(o.complement));
  const runs = new Map(lots.flatMap((l): [string, RunSalle][] => (l.machine && lus.has(l.cle) ? [[l.cle, lus.get(l.cle)!.r]] : [])));
  const rivieres = o.machines.map((m) => riviereDe(m, lots.filter((l) => l.machine === m.nom), o, runs));
  const dessines = new Set(lots.flatMap((l) => (l.lots ? l.lots.map((x) => `${l.projet}:${x}`) : [l.cle])));
  return { lots: trier(lots, o.machines), totaux: totauxDe(lots, rivieres), rivieres, afaire: aFaire(o.complement, file, dessines), runs,
    arretes: [...lus].flatMap(([cle, { r }]) => (!absorbe(cle) && arreteSeul(r, journalDe(cle), dansLaFile.has(cle), o.maintenant) ? [r] : [])) };
}

/** « 1 h 14 » depuis le début de la carte jusqu'à maintenant, ou jusqu'à l'heure où elle s'arrête. */
export const dureeDeCarte = (l: PlaceLot, maintenant: Date): string =>
  dureeDite((l.jusqua ? Date.parse(l.jusqua) : maintenant.getTime()) - Date.parse(l.depuis));
