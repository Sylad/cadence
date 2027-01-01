// L1126 : ce que la salle lit hors des états locaux. Une machine distante se lit par ssh (`cadence salle --etat` lancé sur elle), par un fichier
// qu'elle écrit, ou par une commande ; une source en plus est un journal au format documenté (docs/salle.md) : une ligne = heure, type, machine,
// lot, texte, séparés par des tabulations. Rien n'est propre à une machine ou à un outil : le moteur d'un dossier n'est qu'une source parmi d'autres.
import { execFile } from 'node:child_process';
import { closeSync, openSync, readSync, statSync, type Stats } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isCalendarDay } from '../dates.js';
import type { MachineConfig, SourceConfig } from './salle-config.js';
import { instantDe, parAjout, prolonger } from './salle-evenements.js';
import { passesLues } from './salle-passes.js';
import type { EtatMachine, Evenement, RunSalle } from './salle-types.js';

const DELAI_MS = 30_000;
/** On ne lit que la fin d'un journal : 8 Mio couvrent les 30 jours des calculs (L1382 : un journal réel passait déjà 1 Mio en 26 jours) ; sinon `tronque` le dit. */
const FIN_JOURNAL = 8 * 1024 * 1024;
/** Un journal plus long garde son premier octet lu tant qu'il n'a pas grandi d'autant : sans quoi chaque ligne neuve ferait tout relire. */
const MARGE_JOURNAL = 1024 * 1024;
export const JOUR_MS = 24 * 3600_000;

/** Une valeur passée au shell distant entre apostrophes. */
const cite = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Ce qu'une commande a rendu : sa sortie, et pourquoi elle a échoué (délai, code, message d'ssh) quand elle a échoué. */
interface Sortie { stdout: string; echec?: string }

function lancer(cmd: string, args: string[]): Promise<Sortie> {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout: DELAI_MS, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (!err) { ok({ stdout }); return; }
      const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
      const echec = e.killed ? `pas de réponse en ${DELAI_MS / 1000} s` : ((stderr || '').trim().split('\n').at(-1) || e.message.trim().split('\n')[0]!);
      ok({ stdout: String(stdout ?? ''), echec });
    });
  });
}

/** La sortie de `cadence salle --etat` d'une machine, validée ; ses runs et ses événements prennent le nom que la config donne à la machine. */
function lireEtatMachine(texte: string, machine: string): EtatMachine {
  let x: unknown;
  try { x = JSON.parse(texte); } catch {
    throw new Error(texte.trim() ? `réponse tronquée ou illisible (${Buffer.byteLength(texte)} octets reçus, JSON de cadence salle --etat attendu)`
      : 'réponse vide (la sortie de cadence salle --etat attendue)');
  }
  const e = x as Partial<EtatMachine> | null;
  if (!e || !Array.isArray(e.runs) || typeof e.lu !== 'string') throw new Error('réponse sans « lu » ni « runs » (la sortie de cadence salle --etat attendue)');
  const runs = e.runs.filter((r): r is RunSalle => !!r && typeof r.id === 'string' && Array.isArray(r.etapes)).map((r) => ({ ...r, machine }));
  // une ligne garde la machine qu'elle nomme (un journal partagé nomme chaque machine) ; sans machine, aucune (spec v3, R3 : jamais celle qui
  // l'exporte) ; une panne est celle de la machine qui l'exporte
  const evenements = (Array.isArray(e.evenements) ? e.evenements : []).filter((v) => !!v && typeof v.heure === 'string')
    .map((v) => ({ ...v, machine: v.panne ? machine : v.machine ?? '' }));
  const sources = Array.isArray(e.sources) ? e.sources.filter((n): n is string => typeof n === 'string') : [];
  return { lu: e.lu, runs, evenements, sources, ...passesLues(e.passes) };
}

/**
 * Une sortie complète est lue même si la commande a échoué après l'avoir écrite (ssh coupé après la réponse) : la donnée est entière, la machine a
 * répondu. Une sortie incomplète d'une commande qui a échoué dit les deux : la coupure et ce qui est arrivé.
 */
function lireSortie(s: Sortie, machine: string): EtatMachine {
  try { return lireEtatMachine(s.stdout, machine); } catch (x) {
    if (!s.echec) throw x;
    throw new Error(s.stdout.trim() ? `coupé pendant la lecture (${Buffer.byteLength(s.stdout)} octets reçus) : ${s.echec}` : s.echec);
  }
}

const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Lit une machine qui n'est pas la locale. Un fichier se réécrit (`cadence salle --etat > fichier` le vide d'abord) : lu au milieu de l'écriture,
 * il est relu une fois 300 ms plus tard avant d'être dit illisible.
 */
export async function lireMachineDistante(m: MachineConfig): Promise<EtatMachine> {
  if (m.lire === 'fichier') {
    try { return lireEtatMachine(await readFile(m.fichier!, 'utf8'), m.nom); } catch (x) {
      if ((x as NodeJS.ErrnoException).code) throw x;
      await attendre(300);
      return lireEtatMachine(await readFile(m.fichier!, 'utf8'), m.nom);
    }
  }
  if (m.lire === 'commande') return lireSortie(await lancer('sh', ['-c', m.commande!]), m.nom);
  const distante = `${m.dossier ? `cd ${cite(m.dossier)} && ` : ''}cadence salle --etat`;
  return lireSortie(await lancer('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', m.hote!, distante]), m.nom);
}

/** L1347 : une ligne datée à plus de 5 min dans le futur n'est pas lue (L1152) ; elle l'est quand son heure vient. */
const FUTUR_MS = 5 * 60_000;

/** L1347 (L1323) : une heure qui existe, et le jour aussi quand elle en dit un. `Date` reporte un 29 février absent au 1er mars, et 24:00 au lendemain. */
const heureExiste = (h: string, min: string, s = '0') => Number(h) < 24 && Number(min) < 60 && Number(s) < 60;
function dateExiste(champ: string): boolean {
  const d = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(champ);
  return !d || (isCalendarDay(d[1]) && (d[2] === undefined || heureExiste(d[2], d[3]!, d[4])));
}

/** Une heure sans date jusqu'à 10 min dans le futur est acceptée telle quelle (horloges de deux machines un peu décalées). */
const AVANCE_HORLOGE_MS = 10 * 60_000;

/**
 * « 14:27 » ou « 14:27:41 » : la dernière fois qu'il a été cette heure locale, à 10 min d'avance près — aujourd'hui ; hier si c'est plus de
 * 10 min dans le futur (revue L1126/t1 : à 00 h 01, une ligne « 23:58 » est d'hier) ; demain si c'est alors dans moins de 10 min (passe 4 :
 * « 00:02 » écrit par une horloge en avance et lu à 23 h 55 est de la minute qui vient, pas d'il y a 23 h 53) ; sinon une date ISO.
 */
export function heureDe(champ: string, maintenant: Date): string | null {
  const hm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(champ);
  if (hm) {
    if (!heureExiste(hm[1]!, hm[2]!, hm[3])) return null;
    const d = new Date(maintenant);
    d.setHours(Number(hm[1]), Number(hm[2]), Number(hm[3] ?? 0), 0);
    const demain = new Date(d);
    demain.setDate(d.getDate() + 1);
    if (demain.getTime() - maintenant.getTime() <= AVANCE_HORLOGE_MS) return demain.toISOString();
    if (d.getTime() - maintenant.getTime() > AVANCE_HORLOGE_MS) d.setDate(d.getDate() - 1);
    return d.toISOString();
  }
  if (!dateExiste(champ)) return null;
  // la date complète sur la ligne, en heure locale : « 2026-12-10 14:27 » (ou « 14:27:41 »), ce qu'écrit un journal tenu plus d'un jour
  const c = DATE_ET_HEURE.exec(champ);
  if (c) {
    const d = new Date(Number(c[1]), Number(c[2]) - 1, Number(c[3]), Number(c[4]), Number(c[5]), Number(c[6] ?? 0));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const t = Date.parse(champ);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}
const DATE_ET_HEURE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/;

const vide = (s: string | undefined) => (!s || s === '-' ? '' : s.trim());

/**
 * Une ligne de journal de moteur, séparée par des espaces : `AAAA-MM-JJ HH:MM MOT [machine] projet:lot texte…` (« 2026-12-10 11:16 LANCÉ portable
 * majordome:L10 », « 2026-12-10 11:20 REVUE veille-web:L9/t1 : conforme »). Le lot est le premier des deux mots qui suivent MOT à porter « : » ;
 * le mot d'avant, s'il y en a un, nomme la machine.
 */
/** Une heure ISO d'un seul champ : le jour, « T », l'heure, et peut-être les millisecondes et la zone (Z ou décalage). */
const estIso = (x: string) => /^\d{4}-\d{2}-\d{2}T/.test(x) && /^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(x.slice(11).replace(/(Z|[+-]\d{2}:?\d{2})$/i, ''));

function ligneEspaces(ligne: string): [string, string, string, string, string] | null {
  const champs = ligne.trim().split(/\s+/);
  // revue du 10-12 23 h 42 : une heure ISO entière, avec Z ou un décalage (« 2026-12-10T11:16:00+01:00 »), est un seul champ ; elle était sautée
  const iso = estIso(champs[0] ?? '');
  const [jour, h] = iso ? [champs[0]!.slice(0, 10), champs[0]!.slice(11)] : [champs[0], champs[1]];
  const [mot, ...mots] = champs.slice(iso ? 1 : 2);
  if (!jour || !h || !mot || !/^\d{4}-\d{2}-\d{2}$/.test(jour) || (!iso && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(h))) return null;
  const estLot = (x: string | undefined) => !!x && /^[\w.@-]+:\S+$/.test(x);
  const i = estLot(mots[0]) ? 0 : estLot(mots[1]) ? 1 : -1;
  const machine = i === 1 ? mots[0]! : '', lot = i >= 0 ? mots[i]! : '', texte = mots.slice(i + 1).join(' ').replace(/^:\s*/, '');
  return [`${jour}T${h}`, mot, machine, lot, texte || mot.toLowerCase()];
}

/** Une ligne de date : `AAAA-MM-JJ` seule sur sa ligne, ou en commentaire (`# AAAA-MM-JJ`) ; elle donne le jour des heures `HH:MM` qui la suivent. */
const LIGNE_DE_DATE = /^#?\s*(\d{4})-(\d{2})-(\d{2})\s*$/;
const HEURE_SEULE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** Une ligne lue, pas encore datée : son champ d'heure et, si une ligne de date la précède dans la partie lue, le minuit local de ce jour et le rang de cette ligne de date. */
interface LigneLue { h: string; jour?: number; section?: number; champs: string[]; brute: string; connue?: LigneConnue }

/**
 * L1347 : les lignes dont la date est écrite sur la ligne, par leur texte. Une ligne de plus dans un journal ne fait ni redécouper ni redater les
 * autres, et l'événement d'une ligne reste le même objet : ce qui s'en tire est gardé aussi.
 */
interface LigneConnue { ev: Evenement; cle: string }
type LignesConnues = Map<string, LigneConnue>;

/** L'heure d'une ligne ; `seule` : son jour n'est pas sûr, `heure` ne fait que la placer dans le fil. */
interface Datee { heure: string | null; seule?: true }

const aLHeure = (jour: number, hm: RegExpExecArray, plusJours = 0): Date => {
  const d = new Date(jour);
  d.setDate(d.getDate() + plusJours);
  d.setHours(Number(hm[1]), Number(hm[2]), Number(hm[3] ?? 0), 0);
  return d;
};

/**
 * L'heure de chaque ligne (revue du 11-12 20 h 14, cause de fond : une ligne `HH:MM` sans date est ambiguë par nature, aucune règle de déduction
 * ne la date juste dans tous les cas ; on ne devine plus). Une ligne est datée POUR DE BON quand :
 * - sa date est sur la ligne (ISO, ou `AAAA-MM-JJ HH:MM`) ;
 * - ou une ligne de date la précède dans la partie lue, et son heure ne recule pas sous cette ligne de date ; une heure qui recule est encore de
 *   ce jour quand le lendemain à cette heure n'a pas encore eu lieu à la date du fichier (`ref`) : c'est une ligne écrite en retard.
 * Toute autre ligne `HH:MM` est une HEURE SEULE (`seule`) : elle reste dans le fil, mais n'entre dans aucun compteur du jour ni accrochage à un
 * run. Son `heure` ne sert qu'à la placer dans le fil, chaque ligne seule (une ligne en retard ne déplace aucune autre) :
 * - sans aucune ligne de date dans la partie lue : la dernière fois qu'il a été cette heure à la date de modification du fichier (heureDe) ;
 * - avant la première ligne de date de la partie lue (journal de plus de 8 Mio qui a perdu la ligne de date de son plus vieux jour, première ligne
 *   de date ajoutée à un journal existant) : la veille de ce jour, jamais le jour du fichier ;
 * - sous une ligne de date, heure qui recule alors que le lendemain a eu lieu (ligne d'après minuit sans nouvelle ligne de date, ou ligne en
 *   retard : on ne sait pas) : le lendemain.
 */
function dater(lignes: LigneLue[], ref: Date): Datee[] {
  const premier = lignes.find((l) => l.jour !== undefined)?.jour;
  let section: number | undefined, max = -1;
  return lignes.map((l): Datee => {
    if (l.connue) return { heure: l.connue.ev.heure };
    const hm = HEURE_SEULE.exec(l.h);
    if (!hm || !heureExiste(hm[1]!, hm[2]!, hm[3])) return { heure: heureDe(l.h, ref) };
    if (l.jour === undefined) return { heure: premier === undefined ? heureDe(l.h, ref) : aLHeure(premier, hm, -1).toISOString(), seule: true };
    if (l.section !== section) { section = l.section; max = -1; }
    const s = Number(hm[1]) * 3600 + Number(hm[2]) * 60 + Number(hm[3] ?? 0);
    if (s >= max) { max = s; return { heure: aLHeure(l.jour, hm).toISOString() }; }
    const demain = aLHeure(l.jour, hm, 1);
    return demain.getTime() > ref.getTime() ? { heure: aLHeure(l.jour, hm).toISOString() } : { heure: demain.toISOString(), seule: true };
  });
}

/** Le minuit local d'une ligne de date, NaN quand ce jour n'existe pas, ou rien quand la ligne n'en est pas une. */
function jourDe(ligne: string): number | undefined {
  const date = LIGNE_DE_DATE.exec(ligne.trim());
  if (!date) return undefined;
  if (!isCalendarDay(date.slice(1, 4).join('-'))) return NaN;
  return new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3])).getTime();
}

/** Les lignes d'un journal, découpées en champs, chacune avec le jour (et le rang) de la ligne de date qui la précède ; commentaires et lignes vides sautés. */
function lignesLues(texte: string, connues?: LignesConnues): LigneLue[] {
  const lues: LigneLue[] = [];
  let jour: number | undefined, section = 0;
  const sous = () => (jour === undefined || Number.isNaN(jour) ? {} : { jour, section });
  for (const ligne of texte.split('\n')) {
    const connue = connues?.get(ligne);
    if (connue) { lues.push({ h: '', champs: [], brute: ligne, connue, ...sous() }); continue; }
    const j = jourDe(ligne);
    if (j !== undefined) { jour = j; section++; }
    if (j !== undefined || !ligne.trim() || ligne.startsWith('#')) continue;
    const champs = ligne.includes('\t') ? ligne.split('\t') : (ligneEspaces(ligne) ?? []);
    const h = champs[0]?.trim();
    if (!h || (Number.isNaN(jour) && HEURE_SEULE.test(h))) continue; // sous une ligne de date impossible, le jour d'une heure seule est inconnu
    lues.push({ h, champs, brute: ligne, ...sous() });
  }
  return lues;
}

/**
 * Les lignes d'un journal au format documenté ; une ligne mal formée (moins de cinq champs, heure illisible) est sautée. La machine d'une ligne est
 * celle qu'elle nomme, sinon aucune (spec v3, R3 : le 11-12, tout le fil était attribué à la machine de la source). Un appel lit un fichier : la
 * n-ième ligne identique (n ≥ 2) porte `fois: n`. `modifie` est la date de modification du fichier (`maintenant` à défaut, jamais après lui).
 * Une ligne `HH:MM` dont le jour n'est pas sûr porte `heureSeule` (dater) : visible au fil, hors des compteurs du jour et des accrochages.
 */
export function lireJournal(texte: string, o: { maintenant: Date; source?: string; modifie?: Date; connues?: LignesConnues; vues?: Map<string, number> }): Evenement[] {
  const evs: Evenement[] = [], vues = o.vues ?? new Map<string, number>(), lues = lignesLues(texte, o.connues);
  const ref = new Date(Math.min(o.maintenant.getTime(), (o.modifie ?? o.maintenant).getTime()));
  const heures = dater(lues, Number.isNaN(ref.getTime()) ? o.maintenant : ref);
  o.connues?.clear(); // ne restent que les lignes de ce texte
  lues.forEach((l, i) => {
    const lue = l.connue ?? ligneDatee(l, heures[i]!, o.source);
    if (!lue) return;
    if (!HEURE_SEULE.test(l.h)) o.connues?.set(l.brute, lue);
    // L1126/t4 (revue de t9) : une ligne identique à une ligne déjà lue de ce fichier est un autre événement, elle porte son rang (`fois`)
    const fois = (vues.get(lue.cle) ?? 0) + 1;
    vues.set(lue.cle, fois);
    evs.push(fois > 1 ? { ...lue.ev, fois } : lue.ev);
  });
  return evs;
}

/** L'événement d'une ligne, et sa clé dans son fichier ; null : mal formée. Recopié : un morceau du texte garderait en mémoire tout le journal dont il vient. */
function ligneDatee({ champs }: LigneLue, { heure, seule }: Datee, nom: string | undefined): LigneConnue | null {
  const [, type, machine, lot, ...reste] = champs;
  if (!heure || !vide(type) || reste.length === 0) return null;
  const source = { ...(nom ? { source: nom } : {}), ...(seule ? { heureSeule: true as const } : {}) };
  const ev = JSON.parse(JSON.stringify({ heure, type: vide(type).toLowerCase(), machine: vide(machine), lot: vide(lot), texte: reste.join('\t').trim(), ...source })) as Evenement;
  return { ev, cle: JSON.stringify([ev.heure, ev.type, ev.machine, ev.lot, ev.texte]) };
}

const FIN_DE_LIGNE = 10;
/**
 * Les octets d'un fichier depuis `debut`, en lignes entières : sans la première, coupée, quand `coupe`, ni la dernière quand elle n'est pas encore finie
 * (une ligne en cours d'écriture, relue entière à la lecture suivante, ferait deux événements). `de` : la place du premier octet rendu.
 */
function octetsDe(fichier: string, taille: number, debut: number, coupe: boolean): { octets: Buffer; de: number } {
  const buf = Buffer.allocUnsafe(Math.max(0, taille - debut)), fd = openSync(fichier, 'r');
  let lus = 0;
  try { lus = readSync(fd, buf, 0, buf.length, debut); } finally { closeSync(fd); }
  const fin = buf.subarray(0, lus).lastIndexOf(FIN_DE_LIGNE) + 1, premier = coupe ? buf.subarray(0, fin).indexOf(FIN_DE_LIGNE) + 1 : 0;
  return { octets: buf.subarray(premier, fin), de: debut + premier };
}

/**
 * Les lignes ajoutées depuis la dernière lecture (L1382) ; null : tout est à relire. Les octets déjà lus sont comparés en entier (une comparaison de
 * mémoire, quelques millisecondes pour 8 Mio) : un journal réécrit sur place, même avec la même fin, n'est jamais pris pour un journal qui a grandi.
 * Une heure seule (`HH:MM`) se date avec les lignes d'avant elle et la date du fichier : un journal qui en porte est relu en entier.
 */
function suiteDe(s: SourceConfig, etat: Stats, avant: LectureGardee | undefined): { octets: Buffer; de: number; texte: string } | null {
  if (!avant?.datees || etat.size < avant.de + avant.octets.length || etat.size - avant.de > FIN_JOURNAL + MARGE_JOURNAL) return null;
  const { octets } = octetsDe(s.fichier, etat.size, avant.de, false), connus = avant.octets.length;
  if (octets.length < connus || !octets.subarray(0, connus).equals(avant.octets)) return null;
  const texte = octets.subarray(connus).toString('utf8');
  return HEURES_SEULES.test(texte) ? null : { octets, de: avant.de, texte };
}
/** Une ligne à tabulations qui commence par une heure seule. */
const HEURES_SEULES = /^[ \t]*\d{1,2}:\d{2}(:\d{2})? *\t/m;

/**
 * L1214 : les lignes d'une source déjà lue, gardées par le serveur d'une lecture à l'autre (toutes les 2 s) tant que son fichier ne change pas —
 * même inode, même taille, même date de modification. Relire un journal inchangé à chaque fois coûtait le tiers du processeur de la salle
 * au repos. Leur heure ne dépend que du texte et de la date du fichier quand celle-ci n'est pas après `maintenant` (lireJournal) : seule une
 * source datée du passé est gardée ; la fenêtre de 24 h est appliquée à chaque lecture (dernieres24h).
 */
export type SourcesLues = Map<string, LectureGardee>;
/** `octets` : ce qui a été lu, à partir de l'octet `de` du fichier ; `vues` : combien de fois chaque ligne y est ; `datees` : aucune heure seule. */
interface LectureGardee extends LectureSource { cle: string; connues: LignesConnues; octets: Buffer; de: number; vues: Map<string, number>; datees: boolean }

/**
 * Les lignes lues d'une source ; `tronque` : le fichier dépasse FIN_JOURNAL, ses premières lignes n'ont pas été lues ;
 * `cle` : l'inode, la taille et la date du fichier, la même d'une lecture à l'autre quand il n'a pas changé.
 */
export interface LectureSource { evs: Evenement[]; tronque: boolean; cle?: string }

type Datation = { maintenant: Date; source: string; modifie: Date };
/** La fin d'un journal, au plus FIN_JOURNAL octets. */
function lectureEntiere(s: SourceConfig, etat: Stats, cle: string, o: Datation & { connues: LignesConnues }): LectureGardee {
  const debut = Math.max(0, etat.size - FIN_JOURNAL), { octets, de } = octetsDe(s.fichier, etat.size, debut, debut > 0);
  const texte = octets.toString('utf8'), vues = new Map<string, number>();
  return { cle, evs: lireJournal(texte, { ...o, vues }), tronque: debut > 0, connues: o.connues, octets, de, vues, datees: !HEURES_SEULES.test(texte) };
}
/** La lecture d'avant et ses lignes ajoutées ; un tableau neuf seulement si une ligne se lit dans l'ajout. */
function avecSuite(avant: LectureGardee, suite: { octets: Buffer; de: number; texte: string }, cle: string, o: Datation): LectureGardee {
  const neuves = lireJournal(suite.texte, { ...o, vues: avant.vues });
  return { ...avant, cle, octets: suite.octets, evs: neuves.length ? prolonger(avant.evs, neuves) : avant.evs };
}

function lireUneSource(s: SourceConfig, maintenant: Date, lues?: SourcesLues): LectureSource {
  const etat = statSync(s.fichier), source = s.nom ?? 'moteur', ou = cleDeSource(s), cle = `${etat.ino}:${etat.size}:${etat.mtimeMs}`;
  const avant = lues?.get(ou), passe = etat.mtimeMs <= maintenant.getTime();
  if (passe && avant?.cle === cle) return avant;
  const suite = passe ? suiteDe(s, etat, avant) : null;
  const lecture = suite ? avecSuite(avant!, suite, cle, { maintenant, source, modifie: etat.mtime }) : lectureEntiere(s, etat, cle, { maintenant, source, modifie: etat.mtime, connues: avant?.connues ?? new Map() });
  if (passe) lues?.set(ou, lecture);
  else lues?.delete(ou);
  return lecture;
}

const aUneDate = (e: Evenement) => !e.heureSeule && !e.panne;
const plusTardive = (evs: readonly Evenement[], depuis: number): number => evs.reduce((max, e) => (aUneDate(e) ? Math.max(max, instantDe(e)) : max), depuis);
const derniereHeure = parAjout((evs) => plusTardive(evs, -Infinity), (avant, neuves) => plusTardive(neuves, avant));
/** Le dernier tri d'un tableau qui a des lignes futures : il vaut de la dernière heure retenue (`de`) à la première écartée (`avant`). */
const triees = new WeakMap<Evenement[], { lues: Evenement[]; de: number; avant: number }>();

/**
 * Les lignes sans celles du futur. Le même tableau revient d'une fois à l'autre tant que les mêmes lignes sont retenues : ce qui se calcule dessus
 * reste gardé. Une heure seule n'a pas de jour sûr.
 */
export function sansFutur(evs: Evenement[], maintenant: Date): Evenement[] {
  const limite = maintenant.getTime() + FUTUR_MS, deja = triees.get(evs);
  if (derniereHeure(evs) <= limite) return evs;
  if (deja && limite >= deja.de && limite < deja.avant) return deja.lues;
  const lues = evs.filter((e) => !aUneDate(e) || instantDe(e) <= limite);
  const avant = evs.reduce((min, e) => (aUneDate(e) && instantDe(e) > limite ? Math.min(min, instantDe(e)) : min), Infinity);
  triees.set(evs, { lues, de: derniereHeure(lues), avant });
  return lues;
}

/** Une panne en cours : son message et l'heure où il est apparu. */
export type Pannes = Map<string, { texte: string; heure: string }>;

/**
 * L'heure d'une panne : celle où ce message est apparu pour cette clé, gardée tant que le message ne change pas (relire une source toujours
 * illisible ne date pas une panne neuve : la vue ne change pas, rien n'est repoussé à la page).
 */
export function heurePanne(pannes: Pannes, cle: string, texte: string, maintenant: Date): string {
  const avant = pannes.get(cle);
  if (avant && avant.texte === texte) return avant.heure;
  pannes.set(cle, { texte, heure: maintenant.toISOString() });
  return maintenant.toISOString();
}

/** `gardees` (L1347) : les dernières lignes lues de chaque source qui ne se lit plus ; elles placent encore les lots, à côté de sa panne. */
interface Lectures { lectures: LectureSource[]; pannes: Evenement[]; gardees: Evenement[][] }

/** La clé d'une source dans SourcesLues. */
const cleDeSource = (s: SourceConfig): string => `${s.nom ?? 'moteur'}\t${s.fichier}`;

/**
 * L1298 : les lignes entières des sources déclarées, plus vieilles que 24 h comprises (les chiffres en comptent 30 jours) ; une source illisible n'a
 * pas de lecture, elle le dit par un événement « source » marqué `panne`, daté de l'apparition de son message (`pannes`, gardé d'une lecture à
 * l'autre par le serveur ; la clé est la place de la source dans la config).
 */
export function lireEntieres(sources: SourceConfig[], maintenant: Date, connues: Pannes = new Map(), lues?: SourcesLues): Lectures {
  const lectures: LectureSource[] = [], pannes: Evenement[] = [], gardees: Evenement[][] = [];
  sources.forEach((s, i) => {
    const cle = `source ${i} ${s.fichier}`;
    try {
      const lue = lireUneSource(s, maintenant, lues), evs = sansFutur(lue.evs, maintenant);
      lectures.push(evs === lue.evs ? lue : { ...lue, evs });
      connues.delete(cle);
    } catch (e) {
      const derniere = lues?.get(cleDeSource(s));
      if (derniere) gardees.push(sansFutur(derniere.evs, maintenant));
      const texte = `${s.fichier} illisible : ${(e as Error).message}`;
      pannes.push({ heure: heurePanne(connues, cle, texte, maintenant), type: 'source', machine: s.machine ?? '', lot: '', texte, source: s.nom ?? 'moteur', panne: true });
    }
  });
  return { lectures, pannes, gardees };
}

/** Ce que le fil et les compteurs prennent d'une lecture : les pannes, puis les lignes des dernières 24 h. */
const dernieres24h = (l: Pick<Lectures, 'lectures' | 'pannes'>, maintenant: Date): Evenement[] =>
  [...l.pannes, ...l.lectures.flatMap((s) => s.evs).filter((e) => maintenant.getTime() - Date.parse(e.heure) <= JOUR_MS)];

/** Les événements des sources déclarées des dernières 24 h, et les pannes de celles qui ne se lisent pas. */
export const lireSources = (sources: SourceConfig[], maintenant: Date, pannes: Pannes = new Map(), lues?: SourcesLues): Evenement[] =>
  dernieres24h(lireEntieres(sources, maintenant, pannes, lues), maintenant);
