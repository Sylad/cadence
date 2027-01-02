// L1382 : les runs de chaque lot, rapprochés de leurs lignes (docs/salle.md, « Calculations »). Un run lu (en cours dans la vue, ou passé : P6) apporte ses
// étapes, son coût et sa fin ; une ligne LANCÉ sans run lu, seulement les lignes de sa suite. Des fonctions pures.
import type { Fournee } from './salle-chiffres.js';
import { estIntegration, estLance } from './salle-evenements.js';
import { estParole, finiRate, motNu, refuseAu, type Journal, type JournalDuLot, type LigneDuLot } from './salle-lignes.js';
import type { MachineSalle, PassageRun, PasseRun, RunSalle } from './salle-types.js';

/** Une ligne LANCÉ et le run qu'elle annonce : 10 min au plus, comme dans la chaîne des étapes (salle-evenements.ts). */
const ECART_MAX = 10 * 60_000;
export const MINUTE = 60_000;
const minuteDe = (t: number): number => Math.floor(t / MINUTE) * MINUTE;

/** Un run lu dans un état, en cours ou passé. */
export interface RunLu {
  id: string; cle: string; projet: string; lot?: string; lots?: string[]; machine: string; debut: number; fin?: number; cout?: number;
  /** null : son état n'a noté aucune étape, son temps de Tests est inconnu. */
  passages: PassageRun[] | null;
  /** Il occupe encore son lot : en vol, en attente ou bloqué. `arret` : depuis quand il n'avance plus. */
  vivant: boolean; enVol: boolean; arret?: number;
  /** Fini sans avoir rendu son travail, selon son état. */
  rate: boolean;
  principale?: boolean;
  /** La dernière lecture de sa machine, quand on ne la lit plus. */
  lu?: string;
}

/** Un run d'un lot : lu, annoncé par une ligne LANCÉ, ou les deux. */
export interface RunDuLot {
  cle: string; debut: number; fin?: number; machine: string; etat?: RunLu;
  /** Ses propres lignes, de son LANCÉ au suivant. */
  lignes: readonly LigneDuLot[];
  refuse: boolean; question: boolean;
  /** Abandonné, arrêté, fini sans commit ou sans avoir rendu son travail. */
  rate: boolean;
}

const INTERROMPUS = new Set(['relance', 'vide', 'arret', 'arrete']);
const FINALES = new Set(['fini', 'a_revoir', 'integre', ...INTERROMPUS]);
const RENDUS = new Set(['integre', 'fini-sans-integration']);

const identite = (id: string, projet: string, debut: number): string => `${id} ${projet} ${debut}`;
const cleDe = (r: { projet: string; lot?: string; id: string }): string => `${r.projet}:${r.lot ?? `#${r.id}`}`;

function luEnPasse(p: PasseRun, machine: string): RunLu {
  return { id: p.id, cle: cleDe(p), projet: p.projet, lot: p.lot, lots: p.lots, machine, debut: Date.parse(p.debut), fin: Date.parse(p.fin), cout: p.cout,
    passages: p.passages.length ? p.passages : null, vivant: false, enVol: false, rate: !RENDUS.has(p.etat), principale: p.principale };
}

function luDansLaVue(r: RunSalle, m: MachineSalle, horsLecture: boolean): RunLu {
  const vivant = r.statut !== 'fini' && !r.arrete && !r.tranche, arret = Date.parse(r.posee ?? r.fin ?? r.dernier), enVol = vivant && r.statut === 'vol';
  return { id: r.id, cle: cleDe(r), projet: r.projet, lot: r.lot, lots: r.lots, machine: m.nom, debut: Date.parse(r.debut), cout: r.cout,
    passages: r.passages?.length ? r.passages : null, vivant, enVol, rate: r.statut === 'bloque', principale: r.integre ? r.principale : undefined,
    ...(vivant ? {} : { fin: arret }), ...(enVol ? {} : { arret }), ...(horsLecture ? { lu: m.lu } : {}) };
}

interface EntreesRuns {
  journal: Journal;
  machines: readonly MachineSalle[];
  /** Les runs passés de chaque machine qui les rend. */
  passes: ReadonlyMap<string, readonly PasseRun[]>;
  horsLecture: (m: MachineSalle) => boolean;
  /** Le projet d'un run, au nom que la salle lui connaît. */
  projet: (r: { projet: string; lot?: string }) => string;
}

/** Une heure impossible ne date aucun run : il est ignoré, comme une ligne. */
const estDate = (r: RunLu): boolean => !Number.isNaN(r.debut) && !Number.isNaN(r.fin ?? 0) && !Number.isNaN(r.arret ?? 0);

const cleDuRun = (r: RunLu): string => identite(r.id, r.projet, r.debut);

/** Les runs passés, chacun une fois : de deux copies lues sur deux machines, la dernière finie ; et la fin que chaque machine a notée. */
function passesLus(o: EntreesRuns): { lus: Map<string, RunLu>; fins: Map<string, number> } {
  const lus = new Map<string, RunLu>(), fins = new Map<string, number>();
  for (const r of [...o.passes].flatMap(([machine, passes]) => passes.map((p) => luEnPasse({ ...p, projet: o.projet(p) }, machine)))) {
    const cle = cleDuRun(r), avant = lus.get(cle);
    fins.set(`${r.machine} ${cle}`, r.fin!);
    if (!avant || avant.fin! < r.fin!) lus.set(cle, r);
  }
  return { lus, fins };
}

/**
 * Tous les runs lus, chacun une fois. Un run encore dans la vue passe avant sa copie passée, dont il prend la fin quand sa machine l'a notée ; une copie
 * qu'une autre machine dit finie après son dernier pas est la plus avancée (L1297) : elle reste.
 */
function runsLus(o: EntreesRuns): RunLu[] {
  const { lus, fins } = passesLus(o);
  for (const m of o.machines) for (const x of m.runs) {
    const r = luDansLaVue(x, m, o.horsLecture(m)), cle = cleDuRun(r), passe = lus.get(cle), fin = fins.get(`${m.nom} ${cle}`);
    const avance = Math.max(fin ?? -Infinity, r.arret ?? Date.parse(x.dernier));
    // fini selon son état mais encore bloqué dans la vue (il attend le lead) : il garde sa place, et sa fin
    if (!passe || (r.vivant && passe.fin! <= avance)) lus.set(cle, fin === undefined ? r : { ...r, fin });
  }
  return [...lus.values()].filter(estDate).sort((a, b) => a.debut - b.debut || a.id.localeCompare(b.id));
}

export interface Runs {
  lus: readonly RunLu[];
  /** Les runs d'un lot, du premier au dernier ; `portes` : aussi ceux des fournées qui l'ont porté, pour son histoire seule (une fournée compte une fois). */
  duLot: (cle: string, portes?: boolean) => RunDuLot[];
  /** Le porteur de la fournée où est encore un lot (§ 3 de la fiche) : il n'a ni parlé ni eu de run depuis, et son porteur n'a pas été relancé seul. */
  porteurDe: (cle: string) => string | undefined;
}

/** Chaque LANCÉ et le run qu'il annonce : les plus proches d'abord, ceux de la même machine avant les autres, un run pour une ligne. */
function rapprocher(lances: readonly number[], lignes: readonly LigneDuLot[], lus: readonly RunLu[]): Map<number, RunLu> {
  const paires = lances.flatMap((i) => lus.map((r) => ({ i, r, ecart: Math.abs(minuteDe(r.debut) - lignes[i]!.t), ailleurs: lignes[i]!.e.machine === r.machine ? 0 : 1 })))
    .filter((p) => p.ecart <= ECART_MAX).sort((a, b) => a.ailleurs - b.ailleurs || a.ecart - b.ecart);
  const pris = new Map<number, RunLu>(), vus = new Set<RunLu>();
  for (const { i, r } of paires) if (!pris.has(i) && !vus.has(r)) { pris.set(i, r); vus.add(r); }
  return pris;
}

/** Ce que les lignes d'un run disent de lui : sa question, sa fin, et s'il a rendu son travail. */
function suiteDe(lignes: readonly LigneDuLot[]): { question?: number; fin?: number; rate?: boolean } {
  const question = lignes.find(({ e }) => motNu(e) === 'question')?.t, finale = lignes.find(({ e }) => FINALES.has(motNu(e)));
  if (!finale) return { question };
  const memeMinute = lignes.filter((l) => l.t === finale.t);
  return { question, fin: finale.t, rate: memeMinute.some(({ e }) => INTERROMPUS.has(motNu(e)) || finiRate(e)) };
}

/** La fin d'un run : celle de son état ; non lu, ou en vol sur une machine qu'on ne lit plus, celle que ses lignes disent (sa question, s'il n'est pas lu). */
function finDuRunLu(etat: RunLu | undefined, suite: ReturnType<typeof suiteDe>, question: number | undefined): number | undefined {
  if (!etat) return question ?? suite.fin;
  return etat.fin ?? (etat.lu ? suite.fin : undefined);
}

function runDuLot(cle: string, j: JournalDuLot | undefined, debutLigne: number | undefined, etat: RunLu | undefined, lignes: readonly LigneDuLot[]): RunDuLot {
  const suite = suiteDe(lignes), debut = etat?.debut ?? debutLigne!;
  const avant = suite.question !== undefined && (suite.fin === undefined || suite.question <= suite.fin) ? suite.question : undefined;
  const fin = finDuRunLu(etat, suite, avant);
  return { cle, debut, ...(fin === undefined ? {} : { fin: Math.max(fin, debut) }), machine: etat?.machine ?? '', ...(etat ? { etat } : {}), lignes,
    refuse: refuseAu(j, debut), question: avant !== undefined, rate: suite.rate ?? etat?.rate ?? false };
}

export function runsDesLots(o: EntreesRuns): Runs {
  const lus = runsLus(o), parLot = new Map<string, RunLu[]>(), portes = new Map<string, RunLu[]>();
  const ranger = (ou: Map<string, RunLu[]>, cle: string, r: RunLu) => { const l = ou.get(cle); if (l) l.push(r); else ou.set(cle, [r]); };
  for (const r of lus) {
    ranger(parLot, r.cle, r);
    for (const lot of r.lots ?? []) if (lot !== r.lot) ranger(portes, `${r.projet}:${lot}`, r);
  }
  const depuis = (cle: string, t: number) => (o.journal.lots.get(cle)?.lignes ?? []).filter((l) => l.t > t), relance = (cle: string, r: RunLu) => (parLot.get(cle)?.at(-1)?.debut ?? -Infinity) > r.debut;
  const porteurDe = (cle: string): string | undefined => {
    const r = portes.get(cle)?.at(-1);
    if (!r || relance(cle, r) || relance(r.cle, r) || depuis(cle, r.debut).some((l) => estParole(l.e) || estIntegration(l.e))) return undefined;
    return depuis(r.cle, r.debut + ECART_MAX).some((l) => estLance(l.e)) ? undefined : r.cle;
  };
  return { lus, porteurDe, duLot: (cle, avecPortes = false) => {
    const j = o.journal.lots.get(cle), lignes = j?.lignes ?? [];
    const siens = [...(parLot.get(cle) ?? []), ...(avecPortes ? portes.get(cle) ?? [] : [])].sort((a, b) => a.debut - b.debut);
    const departsLus = lignes.flatMap((l, i) => (motNu(l.e) === 'lance' ? [i] : [])), pris = rapprocher(departsLus, lignes, siens), annonces = new Set(pris.values());
    /** La place d'un run dans les lignes de son lot : après son LANCÉ, sinon à la minute de son lancement. */
    const departs = [...departsLus.map((i) => ({ i: i + 1, t: lignes[i]!.t, etat: pris.get(i), machine: lignes[i]!.e.machine })),
      ...siens.filter((r) => !annonces.has(r)).map((r) => ({ i: lignes.filter((l) => l.t < minuteDe(r.debut)).length, t: r.debut, etat: r, machine: r.machine }))]
      .sort((a, b) => a.i - b.i || a.t - b.t);
    return departs.map((d, k) => {
      const suivant = departs[k + 1], siennes = lignes.slice(d.i, suivant?.i).filter((l) => motNu(l.e) !== 'lance');
      const r = runDuLot(cle, j, d.t, d.etat, siennes);
      return d.etat ? r : { ...r, machine: d.machine };
    });
  } };
}

/** L1382 : les fournées que disent des runs lus, chacune une fois (salle-chiffres.ts les compte). */
export function fourneesDe(runs: readonly Pick<RunSalle, 'projet' | 'lot' | 'lots' | 'debut'>[]): Fournee[] {
  const vues = new Map<string, Fournee>();
  for (const { projet, lot, lots, debut } of runs) {
    if (!lot || !lots || lots.length < 2) continue;
    vues.set(`${projet}:${lot} ${debut}`, { porteur: `${projet}:${lot}`, portes: lots.filter((l) => l !== lot).map((l) => `${projet}:${l}`), debut: Date.parse(debut) });
  }
  return [...vues.values()].sort((a, b) => a.debut - b.debut || a.porteur.localeCompare(b.porteur));
}
