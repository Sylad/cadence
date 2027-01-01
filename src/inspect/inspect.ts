// `cadence inspect` : l'inspection des runs de `cadence run` d'un jour, sans modèle ni écriture. Le temps de chaque lot (runs, portes, sessions),
// les pertes classées par cause, la cause déjà vue un jour d'avant (récidive) et le lot du plan qui la traite, ou la commande `raf add` qui l'ouvrirait.
// Base : l'agent inspecteur-travaux ; la source est l'état des runs (perf-runs.ts).
import { toDay } from '../dates.js';
import { finEcrite, sansSessionJouee, type ProjectRun } from '../perf/perf-runs.js';
import { court } from '../../scripts/pieces-run.mjs';
import { compactagePerdu, direMesure, partCompactage } from '../../scripts/compactages-run.mjs';
import { addParts, redGates, roundParts, sumParts, type RedGateParts } from './red-gate.js';
import { causeSansCommit } from '../../scripts/arbre-du-run.mjs'; // revue L1236 (défaut 1)

type Category = 'porte rouge' | 'rendu au lead' | 'refus d\'intégration' | 'conflit' | 'correction après revue' | 'reprise du lead' | 'compactage';
/**
 * Où l'erreur a été détectée : le commit manquant, la porte, la revue, l'intégration ; null : une reprise lue dans git
 * ne dit pas son niveau, un échec ou un environnement périmé n'est détecté à aucun d'eux.
 */
type Level = 'commit' | 'porte' | 'revue' | 'intégration' | null;

interface Loss {
  lot: string;
  category: Category;
  /** Étiquette courte et stable : c'est elle que la récidive compare d'un jour à l'autre. */
  cause: string;
  /** Durée perdue ; null : non mesurée (porte d'un run sans `portes`, journal ancien ; reprise du lead, que git ne date pas en durée). */
  minutes: number | null;
  level: Level;
  /** L1386 : la part de `minutes` qu'une autre perte du même run compte déjà ; retirée du total. */
  alreadyCounted?: number;
  /** L1386 : les trois parts d'une porte rouge mesurée, et si aucune porte verte ne l'a suivie. */
  parts?: RedGateParts;
  noGreen?: boolean;
}

export interface LotTime {
  /** `projet:lot`. */
  lot: string;
  /** Runs finis du lot ce jour-là, et leurs minutes de mur (début → fin de chaque run). */
  runs: number;
  minutes: number;
  /** Minutes de porte (somme des durées des portes jouées) et nombre de portes ; null (n/d) quand un run du lot n'a pas de `portes` (journal ancien) :
   * jamais 0. */
  gateMinutes: number | null;
  gates: number | null;
  /** Sessions Claude Code jouées (`passes` de l'état). */
  sessions: number;
  /** Corrections par niveau de détection : la porte (une porte rouge rendue à la session), la revue (un run de correction après revue non conforme). */
  fixes: { porte: number; revue: number };
  /** L'état final du dernier run du lot (integre, porte-rouge, conflit…). */
  last: string;
  /** Ce que chaque run du lot a eu à lire avant d'écrire, dans l'ordre des runs. */
  readings: Reading[];
}

/** L1276 (#104) : le mode d'un run et ses pièces à lire en entier ; null (n/d) : l'état du run ne le dit pas, jamais « léger » ni 0. */
interface Reading {
  run: string;
  mode: string | null;
  /** Chaque pièce, relative au dépôt ou au worktree du run, absolue hors d'eux ; `bytes` : sa taille au lancement. */
  pieces: { path: string; bytes: number | null }[] | null;
  /** Le total des tailles connues, null quand une pièce n'en a pas. */
  bytes: number | null;
}

/** L1304 (#106) : les compactages d'un run fini ; `count` null : non mesurés (run d'avant la mesure, transcription absente), jamais 0. */
interface Compaction {
  lot: string;
  run: string;
  count: number | null;
  /** Durées connues ; null quand aucune ne l'est. `unknown` : compactages sans durée ; `missingSessions` : sessions du run sans transcription lisible. */
  minutes: number | null;
  unknown: number;
  missingSessions: number;
  /** Part de la durée du run, en %, et le seuil du projet (`run.compactLossPercent`, null : aucun). */
  share: number | null;
  threshold: number | null;
  /** Au-delà du seuil : du temps perdu. */
  lost: boolean;
}

/** Une reprise à la main du lead, lue dans git : un commit « correctif du lead » ou « rebase du lead » d'un lot, à sa date. */
export interface Retake {
  lot: string;
  cause: 'correctif du lead' | 'rebase du lead';
  at: number;
}

export interface Cause {
  category: Category;
  cause: string;
  /** Somme des durées mesurées ; null quand aucune ne l'est. */
  minutes: number | null;
  /** Pertes de durée non mesurée (n/d), comptées à part de `minutes`. */
  unmeasured: number;
  /** L1386 : les minutes qu'une autre perte du même run compte déjà, retirées de `lostMinutes`. */
  alreadyCounted: number;
  /** L1386 : pour « porte rouge » seulement, les trois parts (leur somme égale `minutes`) ; `noGreen` : portes rouges comptées jusqu'à la fin du run. */
  parts?: RedGateParts;
  noGreen?: number;
  lots: string[];
  count: number;
  level: Level;
  /** Jours d'avant où la même cause est déjà passée (les plus récents d'abord). */
  seenIn: string[];
  /** Un lot du plan qui la traite, ou rien ; `after` : il a été terminé après le jour inspecté, son mécanisme n'a pas pu jouer dedans. */
  planLot: { id: string; status: string; finished?: string; after?: boolean } | null;
  /**
   * Récidive : déjà vue, et aucun lot du plan ne l'a supprimée (aucun lot, ou un lot qui n'est pas terminé n'est pas une suppression livrée).
   * Une cause traitée par un lot terminé après le jour inspecté n'en est pas une : ce que ce jour a perdu, le mécanisme livré depuis le supprime,
   * et c'est le jour suivant qui le mesure.
   */
  recidive: boolean;
  proposal: string | null;
}

export interface Inspection {
  /** Le jour inspecté (AAAA-MM-JJ) : celui où les runs ont fini. */
  day: string;
  lots: LotTime[];
  /** Un élément par run fini, dans l'ordre des lots ; un run refusé au lancement, sans session, n'en a pas. */
  compactions: Compaction[];
  causes: Cause[];
  totalMinutes: number;
  /** Minutes perdues mesurées, `alreadyCounted` des causes retiré ; `unmeasured` : pertes de durée n/d, hors de ce compte. */
  lostMinutes: number;
  unmeasured: number;
}

export interface PlanLot {
  project: string;
  id: string;
  title: string;
  status: string;
  /** Date de fin du lot (AAAA-MM-JJ), s'il est terminé. */
  finished?: string;
}

const dixieme = (n: number) => Math.round(n * 10) / 10;
const minutesOf = (ms: number) => Math.round((ms / 60_000) * 10) / 10;

/**
 * Les reprises du lead dans un `git log --format='%aI %s'` d'un projet : le sujet d'un commit de plan « plan: <lot> … »
 * qui dit « correctif du lead » ou « rebase du lead » ; tout autre commit est ignoré.
 */
export function parseRetakes(log: string, project: string): Retake[] {
  const out: Retake[] = [];
  for (const line of log.split('\n')) {
    const m = /^(\S+) plan: (\S+) .*\b(correctif du lead|rebase du lead)\b/.exec(line);
    if (!m) continue;
    const at = Date.parse(m[1]!);
    if (!Number.isNaN(at)) out.push({ lot: `${project}:${m[2]!}`, cause: m[3] as Retake['cause'], at });
  }
  return out;
}

/** L'étiquette d'un refus d'intégration : le motif sans ses détails (« tests rouges au sommet intégré (npx vitest… » → « tests rouges au sommet intégré »). */
function refusLabel(reason: string): string {
  const after = reason.replace(/^intégration (?:refusée|impossible)\s*:?\s*/, '');
  const head = after.split(/ \(|;|:/)[0]!.trim();
  return head === '' ? 'refus sans motif' : head.slice(0, 60);
}

/** Les fins d'un run rendu au lead hors intégration, leur étiquette stable et leur niveau de détection. */
const RENDUS: Record<string, { cause: string; level: Level }> = {
  'porte-rouge': { cause: 'porte rouge après corrections', level: 'porte' },
  'sans-commit': { cause: 'run sans commit', level: 'commit' },
  'sans-porte': { cause: 'run sans porte', level: 'porte' },
  connexion: { cause: 'connexion de Claude Code perdue (L922)', level: null },
  'plafond-cout': { cause: 'plafond de coût du lot (L971)', level: null },
  'contrat-incomplet': { cause: 'contrat incomplet (L1254)', level: null },
  echec: { cause: 'échec du run', level: null },
};

/**
 * L1105 : un environnement périmé vu à la porte (la session a travaillé pour rien, le défaut à corriger) n'est pas un refus au lancement (0 $, aucune
 * session : la vérification du départ a joué son rôle) ; une seule étiquette rendait illisible la mesure « aucun run rendu périmé à la porte ».
 */
const causePerime = (s: ProjectRun) => (s.perime_au_lancement || s.interrompu_au_lancement
  ? 'environnement périmé au lancement (aucune session, 0 $)' : 'environnement périmé à la porte');

/** La fin d'un run (instant), ou null : un run en cours, en attente, ou sans date de fin lisible n'est pas inspecté.
 * Un run fini sans intégration est clos après sa revue, parfois un autre jour : sa fin est celle qu'il a écrite, pas sa clôture. */
const endOf = (s: ProjectRun): number | null => {
  const ecrite = s.etat === 'fini-sans-integration' ? finEcrite(s) : undefined;
  const t = Date.parse(s.fin ?? ecrite ?? s.clos?.date ?? '');
  return Number.isNaN(t) ? null : t;
};
/** Le jour (local, comme `raf`) où un run a fini. */
const runDay = (s: ProjectRun): string | null => {
  const t = endOf(s);
  return t === null ? null : toDay(new Date(t));
};
const FINIS = new Set(['integre', 'fini-sans-integration', 'porte-rouge', 'sans-commit', 'conflit', 'sans-porte', 'refus-integration', 'environnement-perime', 'plafond-cout', 'connexion', 'contrat-incomplet', 'echec']);

/**
 * Les pertes d'un run fini : ses portes rouges, puis sa fin quand elle n'est pas une intégration (le temps du run, que
 * le lead doit reprendre), ou sa correction après revue.
 */
function lossesOfRun(lot: string, s: ProjectRun, minutes: number): Loss[] {
  const out: Loss[] = [];
  const reds = redGates(s, endOf(s)!);
  const fixes = Array.isArray(s.corrections) ? s.corrections.length : 0;
  // Une porte rouge rendue à la session est une correction ; sans `portes` (journal ancien), ou sans la porte rouge qui lui répond, sa durée est n/d.
  for (let i = 0; i < Math.max(fixes, reds.length); i++) {
    const red = reds[i];
    out.push({ lot, category: 'porte rouge', cause: 'tests rouges à la porte', minutes: red ? sumParts(red.parts) : null, level: 'porte', ...red });
  }
  if (s.correction_revue) out.push({ lot, category: 'correction après revue', cause: 'revue non conforme', minutes, level: 'revue' });
  if (s.etat === 'refus-integration') out.push({ lot, category: 'refus d\'intégration', cause: refusLabel(s.detail ?? ''), minutes, level: 'intégration' });
  else if (s.etat === 'conflit') out.push({ lot, category: 'conflit', cause: 'conflit de rebase', minutes, level: 'intégration' });
  else if (s.etat === 'environnement-perime') out.push({ lot, category: 'rendu au lead', cause: causePerime(s), level: null, minutes });
  else if (s.etat === 'sans-commit' && causeSansCommit(s.detail).laisse) out.push({ lot, category: 'rendu au lead', cause: 'run au travail laissé hors du commit', level: 'commit', minutes }); // revue L1236 : des commits, mais un fichier laissé
  else if (RENDUS[s.etat]) out.push({ lot, category: 'rendu au lead', ...RENDUS[s.etat]!, minutes });
  // L1386 : une autre perte compte le run entier, le temps de ses portes rouges compris.
  const whole = out.some((l) => l.category !== 'porte rouge');
  return [...out.map((l) => (whole && l.parts ? { ...l, alreadyCounted: l.minutes ?? 0 } : l)), ...compactionLoss(lot, s, out)];
}

/**
 * L1304 : seule une porte rouge laisse le reste du run hors des pertes ; toute autre perte compte déjà le run entier, compactage compris.
 * L1386 : l'état ne dit pas quand le run a compacté ; ce qui tient dans la correction d'une porte rouge est tenu pour déjà compté, jamais deux fois.
 */
function compactionLoss(lot: string, s: ProjectRun, others: Loss[]): Loss[] {
  if (!s.compactages || !compactagePerdu(s.compactages) || others.some((l) => l.category !== 'porte rouge')) return [];
  const minutes = minutesOf(s.compactages.ms), inFixes = dixieme(others.reduce((n, l) => n + (l.parts?.fix ?? 0), 0));
  return [{ lot, category: 'compactage', cause: 'compactage au-delà du seuil', minutes, level: null, alreadyCounted: Math.min(minutes, inFixes) }];
}

/** Le chemin d'une pièce tel que le lead le nomme : relatif au worktree du run ou au dépôt, sinon absolu. */
function pathSaid(s: ProjectRun, p: string): string {
  const root = [s.worktree, s.repo].find((r) => r && p.startsWith(`${r}/`));
  return root ? p.slice(root.length + 1) : p;
}
function readingOf(s: ProjectRun): Reading {
  // les figures qu'une pièce cite, exigées par le hook de lecture, n'ont que leur taille dans l'état (lecture(), scripts/pieces-run.mjs) : listées avec les pièces
  const lus = Array.isArray(s.pieces) ? [...new Set([...s.pieces, ...Object.keys(s.pieces_octets ?? {})])] : null;
  const pieces = lus ? lus.map((p) => ({ path: pathSaid(s, p), bytes: s.pieces_octets?.[p] ?? null })) : null;
  const known = pieces !== null && pieces.every((p) => p.bytes !== null);
  return { run: s.id, mode: s.mode ?? null, pieces, bytes: known ? pieces.reduce((n, p) => n + (p.bytes ?? 0), 0) : null };
}

function compactionOf(lot: string, s: ProjectRun): Compaction {
  const c = s.compactages, part = c ? partCompactage(c) : null;
  const known = c && (c.nombre === 0 || c.nombre > c.sans_duree);
  return { lot, run: s.id, count: c?.nombre ?? null, minutes: known ? minutesOf(c.ms) : null, unknown: c?.sans_duree ?? 0,
    missingSessions: c?.sessions_illisibles ?? 0, share: part, threshold: c?.seuil_pct ?? null, lost: compactagePerdu(c) };
}

interface Result {
  lots: LotTime[];
  compactions: Compaction[];
  losses: Loss[];
}

/** Le temps, les portes, les sessions et les corrections des runs d'un lot. */
function lotTime(lot: string, runs: ProjectRun[]): LotTime {
  const t: LotTime = { lot, runs: runs.length, minutes: 0, gateMinutes: 0, gates: 0, sessions: 0, fixes: { porte: 0, revue: 0 }, last: runs.at(-1)!.etat,
    readings: runs.map(readingOf) };
  for (const s of runs) {
    t.minutes = Math.round((t.minutes + runMinutes(s)) * 10) / 10;
    // Un run sans `portes` (journal ancien) a joué des portes qu'on ne connaît pas : le compte du lot devient n/d, pas un 0 ni un compte partiel.
    if (!Array.isArray(s.portes)) t.gates = t.gateMinutes = null;
    else if (t.gates !== null && t.gateMinutes !== null) {
      t.gates += s.portes.length;
      t.gateMinutes = Math.round((t.gateMinutes + minutesOf(s.portes.reduce((a, p) => a + (Number(p.duree_s) || 0), 0) * 1000)) * 10) / 10;
    }
    t.sessions += Array.isArray(s.passes) ? s.passes.length : 0;
    t.fixes.porte += Array.isArray(s.corrections) ? s.corrections.length : 0;
    t.fixes.revue += s.correction_revue ? 1 : 0;
  }
  return t;
}
/** Les minutes de mur d'un run fini, de son début à sa fin. */
const runMinutes = (s: ProjectRun): number => minutesOf(Math.max(0, endOf(s)! - Date.parse(s.debut)));

/**
 * Le temps, les portes et les pertes de chaque lot dans les runs donnés ; `retakes` : les reprises du lead du jour, une
 * perte chacune (durée non mesurée : git ne la dit pas).
 */
export function measureRuns(states: ProjectRun[], retakes: Retake[] = []): Result {
  const byLot = new Map<string, ProjectRun[]>();
  for (const s of [...states].sort((a, b) => a.debut.localeCompare(b.debut)))
    if (s.lot && FINIS.has(s.etat) && endOf(s) !== null) byLot.set(`${s.project}:${s.lot}`, [...(byLot.get(`${s.project}:${s.lot}`) ?? []), s]);
  const lots = [...byLot].map(([lot, runs]) => lotTime(lot, runs));
  const losses = [...byLot].flatMap(([lot, runs]) => runs.flatMap((s) => lossesOfRun(lot, s, runMinutes(s))));
  for (const r of retakes) losses.push({ lot: r.lot, category: 'reprise du lead', cause: r.cause, minutes: null, level: null });
  return { lots, losses, compactions: [...byLot].flatMap(([lot, runs]) => runs.filter((s) => !sansSessionJouee(s)).map((s) => compactionOf(lot, s))) };
}

/** L1386 : les trois parts des portes rouges mesurées d'une cause, et celles qu'aucun vert n'a suivies ; rien quand aucune n'est mesurée. */
function redGateSums(ls: Loss[], total: number | null): Pick<Cause, 'parts' | 'noGreen'> {
  const measured = ls.flatMap((l) => (l.parts ? [l.parts] : []));
  return total === null || measured.length === 0 ? {} : { parts: roundParts(measured.reduce(addParts), total), noGreen: ls.filter((l) => l.noGreen).length };
}

/** Les causes de plus de zéro occurrence, regroupées par catégorie et étiquette. */
function groupCauses(losses: Loss[]): Array<Omit<Cause, 'seenIn' | 'planLot' | 'recidive' | 'proposal'>> {
  const map = new Map<string, Loss[]>();
  for (const l of losses) map.set(`${l.category}\u0000${l.cause}`, [...(map.get(`${l.category}\u0000${l.cause}`) ?? []), l]);
  const total = (ls: Loss[]) => (ls.every((l) => l.minutes === null) ? null : dixieme(ls.reduce((s, l) => s + (l.minutes ?? 0), 0)));
  return [...map.values()].map((ls) => ({
    category: ls[0]!.category,
    cause: ls[0]!.cause,
    minutes: total(ls),
    unmeasured: ls.filter((l) => l.minutes === null).length,
    alreadyCounted: dixieme(ls.reduce((n, l) => n + (l.alreadyCounted ?? 0), 0)),
    ...redGateSums(ls, total(ls)),
    lots: [...new Set(ls.map((l) => l.lot))],
    count: ls.length,
    level: ls[0]!.level,
  }));
}

/**
 * Ce qu'un titre du plan dit quand son lot traite la cause : « conflit » seul ne suffit pas (le lot de l'inspection les
 * énumère toutes), « conflit de … » oui.
 */
function keywords(c: { category: Category; cause: string }): RegExp[] {
  if (c.cause === 'conflit de rebase') return [/conflits? (de|d'|sur|en|entre)\b/i];
  if (c.cause.startsWith('environnement périmé')) return [/environnement périmé/i]; // L1105 : à la porte ou au lancement, le même lot du plan les traite
  return [new RegExp(c.cause.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')];
}

const MECHANISM: Record<Category, string> = {
  'porte rouge': 'le brief ou la porte rapide fait voir à la session, avant la porte, les tests qu\'elle casse (niveau : source)',
  'rendu au lead': 'le run fait lui-même le geste que le lead reprend à la main (niveau : source)',
  'refus d\'intégration': 'le brief donne au lot, dès le départ, ce que l\'intégration refuse (niveau : source)',
  conflit: 'les fichiers en conflit sont déclarés en ressource, deux runs n\'y écrivent plus ensemble (niveau : source)',
  'correction après revue': 'le brief porte la règle que la revue a trouvée manquante (niveau : source)',
  'reprise du lead': 'le run fait lui-même le geste que le lead reprend à la main (niveau : source)',
  compactage: 'le contexte du run reste court (sorties bornées, lecture par tranches, lot découpé) (niveau : source)',
};

/** Le lot du plan qui traite la cause, en préférant un lot terminé (un mécanisme livré) puis le plus récent. */
function planLotFor(c: { category: Category; cause: string }, plan: PlanLot[]): PlanLot | null {
  const words = keywords(c);
  const hits = plan.filter((p) => p.status !== 'dropped' && words.some((w) => w.test(p.title)));
  return hits.find((p) => p.status !== 'done') ?? hits[hits.length - 1] ?? null;
}

function proposalFor(c: { category: Category; cause: string }): string {
  return `raf add --estimate 0.25 -- "${c.cause} : ${MECHANISM[c.category]} ; mesure : 0 ${c.category} « ${c.cause} » par jour"`;
}

/** Les jours où des runs ont fini, du plus récent au plus ancien. */
export function runDays(states: ProjectRun[]): string[] {
  return [...new Set(states.filter((s) => s.lot && FINIS.has(s.etat)).map(runDay).filter((d): d is string => d !== null))].sort().reverse();
}

/**
 * L'inspection des runs finis le jour `day` ; la récidive se cherche dans les 30 jours de runs d'avant ; `retakes` :
 * toutes les reprises lues dans git (celles du jour comptent).
 */
export function inspectRuns(states: ProjectRun[], day: string, plan: PlanLot[], retakes: Retake[] = []): Inspection {
  const ofDay = (d: string) => states.filter((s) => runDay(s) === d);
  const retakesOf = (d: string) => retakes.filter((r) => toDay(new Date(r.at)) === d);
  const { lots, losses, compactions } = measureRuns(ofDay(day), retakesOf(day));
  const earlier = runDays(states).filter((d) => d < day).slice(0, 30).map((d) => ({ day: d, causes: groupCauses(measureRuns(ofDay(d), retakesOf(d)).losses) }));
  // Le plan qui traite une cause est celui du projet des runs : les lots des autres projets du dossier n'en disent rien.
  const projects = new Set([...lots.map((l) => l.lot), ...losses.map((l) => l.lot)].map((l) => l.split(':')[0]!));
  const ownPlan = plan.filter((p) => projects.has(p.project) || projects.has(p.project.split('/').pop()!));
  const causes: Cause[] = groupCauses(losses).map((c) => {
    const seenIn = earlier.filter((e) => e.causes.some((x) => x.category === c.category && x.cause === c.cause)).map((e) => e.day);
    const planLot = planLotFor(c, ownPlan);
    // Une cause traitée par un lot terminé après le jour inspecté n'est pas une récidive.
    const after = planLot?.status === 'done' && planLot.finished !== undefined && planLot.finished > day;
    const recidive = seenIn.length > 0 && !after;
    const lotRef = planLot ? { id: `${planLot.project}:${planLot.id}`, status: planLot.status, ...(after ? { finished: planLot.finished, after } : {}) } : null;
    return { ...c, seenIn, planLot: lotRef, recidive, proposal: planLot && (planLot.status !== 'done' || after) ? null : proposalFor(c) };
  });
  // Une durée n/d ne se classe pas : à minutes mesurées égales, la cause la plus fréquente d'abord.
  causes.sort((a, b) => Number(b.recidive) - Number(a.recidive) || (b.minutes ?? 0) - (a.minutes ?? 0) || b.count - a.count);
  const lostMinutes = Math.round(causes.reduce((s, c) => s + (c.minutes ?? 0) - c.alreadyCounted, 0) * 10) / 10;
  return {
    day, lots, compactions, causes, totalMinutes: Math.round(lots.reduce((s, l) => s + l.minutes, 0) * 10) / 10, lostMinutes,
    unmeasured: causes.reduce((s, c) => s + c.unmeasured, 0),
  };
}

const pad = (s: string | number, n: number) => String(s).padEnd(n);
const RETAKE_CAUSES: ReadonlySet<string> = new Set<Retake['cause']>(['correctif du lead', 'rebase du lead']);

/** La durée d'une cause : ses minutes mesurées, et à part ce qui ne l'est pas (n/d), jamais un 0 pour une durée inconnue. */
function durationOf(c: Cause): string {
  if (RETAKE_CAUSES.has(c.cause)) return 'durée dans git, non mesurée';
  if (c.minutes === null) return 'durée n/d';
  return c.unmeasured > 0 ? `${c.minutes} min (+ ${c.unmeasured} de durée n/d)` : `${c.minutes} min`;
}
const nd = (v: number | string | null) => (v === null ? 'n/d' : v);

/** L1386 : sous la ligne d'une cause, les parts de ses portes rouges et ce qui est retiré du total parce que déjà compté. */
function detailLines(c: Cause): string[] {
  const out: string[] = [];
  if (c.parts) out.push(`    porte rouge ${c.parts.gate} min + correction et attentes ${c.parts.fix} min + porte rejouée ${c.parts.replay} min`);
  if (c.noGreen) out.push(`    ${c.noGreen} porte(s) rouge(s) sans porte verte ensuite : comptée(s) jusqu'à la fin du run`);
  const why = c.category === 'compactage' ? 'la correction d\'une porte rouge du même run peut déjà les compter' : 'la perte du run entier les compte déjà';
  if (c.alreadyCounted > 0) out.push(`    ${c.alreadyCounted} min retirée(s) du total perdu : ${why}`);
  return out;
}

/** La ligne d'une cause, son détail, et la suite qu'elle appelle (lot du plan ou commande proposée). */
function causeLines(c: Cause): string[] {
  const more = c.seenIn.length > 3 ? `, +${c.seenIn.length - 3}` : '';
  const seen = c.seenIn.length > 0 ? ` · RÉCIDIVE (déjà vue : ${c.seenIn.slice(0, 3).join(', ')}${more})` : '';
  const level = c.level ? ` · détectée à : ${c.level}` : '';
  const head = [`${c.recidive ? '⚠' : '-'} ${c.category} · ${c.cause} : ${durationOf(c)}, ${c.count} fois, ${c.lots.length} lot(s)${level}${seen}`, ...detailLines(c)];
  if (c.proposal) return [...head, `    ${c.planLot ? `lot du plan à relire : ${c.planLot.id} (${c.planLot.status}) ; ` : ''}proposition : ${c.proposal}`];
  if (c.planLot?.after) return [...head, `    traitée après ce jour : ${c.planLot.id} (${c.planLot.status} le ${c.planLot.finished}), à mesurer sur les runs suivants`];
  return c.planLot ? [...head, `    au plan : ${c.planLot.id} (${c.planLot.status})`] : head;
}

/** Les modes des runs d'un lot, chacun une fois (« leger+complet »). */
const modesOf = (l: LotTime) => [...new Set(l.readings.map((r) => nd(r.mode)))].join('+');
const sizeSaid = (n: number | null) => (n === null ? 'taille n/d' : court(n));

/** Une ligne par run qui a eu des pièces à lire : leur nombre, leur taille totale, puis chacune, la plus lourde d'abord. */
function readingLines(l: LotTime): string[] {
  return l.readings.flatMap((r) => {
    if (r.pieces === null) return r.mode === null ? [] : [`pièces ${l.lot} (${r.run}, mode ${r.mode}) : n/d`]; // rien de lu : la colonne « mode » dit déjà n/d
    if (r.pieces.length === 0) return [];
    const each = [...r.pieces].sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0)).map((p) => `${p.path} ${sizeSaid(p.bytes)}`);
    return [`pièces ${l.lot} (${r.run}, mode ${nd(r.mode)}) : ${r.pieces.length}, ${sizeSaid(r.bytes)} : ${each.join(', ')}`];
  });
}

/** L1304 : le total des compactages du jour, puis une ligne par run qui a compacté ; une durée absente est dite inconnue, un run sans mesure non mesuré. */
function compactionLines(all: Compaction[]): string[] {
  const mesures = all.filter((c) => c.count !== null), non = all.length - mesures.length;
  if (all.length === 0) return [];
  if (mesures.length === 0) return [`compactages : non mesurés (${non} run(s))`];
  const n = mesures.reduce((s, c) => s + c.count!, 0), inconnus = mesures.reduce((s, c) => s + c.unknown, 0);
  const minutes = dixieme(mesures.reduce((s, c) => s + (c.minutes ?? 0), 0)), dont = inconnus ? `, dont ${inconnus} de durée inconnue` : '';
  const toutInconnu = n ? ', durée inconnue' : '';
  const duree = n === inconnus ? toutInconnu : ` en ${minutes} min${dont}`;
  const dit = (c: Compaction) => direMesure({
    nombre: c.count!, minutes: c.minutes ?? 0, part: c.share, sans_duree: c.unknown, sessions_illisibles: c.missingSessions,
  });
  return [`compactages : ${n}${duree}, sur ${mesures.length} run(s) mesuré(s)${non ? `, ${non} non mesuré(s)` : ''}`,
    ...mesures.filter((c) => c.count! > 0 || c.missingSessions > 0).map((c) => `compactage ${c.lot} (${c.run}) : ${dit(c)}${c.lost ? `, au-delà du seuil de ${c.threshold} %` : ''}`)];
}

/** Le tableau imprimé par `cadence inspect`. */
export function renderInspection(i: Inspection): string[] {
  const unmeasured = i.unmeasured > 0 ? ` (+ ${i.unmeasured} perte(s) de durée n/d)` : '';
  const out = [`inspection des runs du ${i.day} : ${i.lots.length} lot(s), ${i.totalMinutes} min de runs, ${i.lostMinutes} min perdues${unmeasured}`];
  // La colonne du lot s'élargit au plus long id (une sous-tâche « projet:Q4/… » dépasse 16 caractères).
  const width = Math.max(16, ...i.lots.map((l) => l.lot.length + 2));
  const modeWidth = Math.max(9, ...i.lots.map((l) => modesOf(l).length + 2));
  const head = `${pad('lot', width)}${pad('runs', 6)}${pad('minutes', 9)}${pad('porte', 8)}${pad('portes', 8)}${pad('sessions', 10)}${pad('mode', modeWidth)}fin`;
  out.push(head);
  for (const l of i.lots)
    out.push(`${pad(l.lot, width)}${pad(l.runs, 6)}${pad(l.minutes, 9)}${pad(nd(l.gateMinutes), 8)}${pad(nd(l.gates), 8)}${pad(l.sessions, 10)}`
      + `${pad(modesOf(l), modeWidth)}${l.last}`);
  out.push(...i.lots.flatMap(readingLines), ...compactionLines(i.compactions));
  const fixes = i.lots.reduce((s, l) => ({ porte: s.porte + l.fixes.porte, revue: s.revue + l.fixes.revue }), { porte: 0, revue: 0 });
  if (fixes.porte + fixes.revue > 0) out.push(`corrections : ${fixes.porte + fixes.revue}, détectées à la porte : ${fixes.porte}, à la revue : ${fixes.revue}`);
  return [...out, ...(i.causes.length === 0 ? ['aucune perte mesurée'] : i.causes.flatMap(causeLines))];
}

/** Le résumé du tour du lead (une ligne) : la première récidive du dernier jour de runs, avec sa proposition ; null sans récidive. */
export function tourSummary(i: Inspection): string | null {
  const c = i.causes.find((x) => x.recidive);
  if (!c) return null;
  return `⚠ inspect ${i.day} : récidive « ${c.cause} » (${c.category}, ${durationOf(c)}, déjà vue ${c.seenIn.length} jour(s) d'avant) · ${c.proposal ?? `au plan : ${c.planLot?.id} (${c.planLot?.status})`}`;
}
