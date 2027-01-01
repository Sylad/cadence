// Le plan en attente : toute écriture de raf (start, drop, todo, status…) sur une branche tenue par un programme, puis `raf attente [appliquer]` ;
// sous un cadence run dont le worktree ne touche pas ce qu'elle écrit, elle passe tout de suite.
import { carryRenumbered, checkRegistryWrite, deferNewDemande, isRegistryWrite, registryCommittedNext, retainedByFailedNew } from './demande-commands.js';
import { writeCommitter } from './attente-commit.js';
import { reviewedAt, seenArgs, verdictQueuedAt } from './gates.js';
import { VERDICT_PERIME } from '../plan/verdict.js';
import { dirname } from 'node:path';
import { toDay } from '../dates.js';
import { parseArgs } from 'node:util';
import { OPTIONS_RAF } from '../../scripts/options-raf.mjs';
import { ARCHIVE_DIR } from '../plan/archive.js';
import {
  applyPending, deferPlanWrite, ECARTEE, type Holder, holderHere, PENDING_PLAN, type PendingWrite, playUntilStuck, readPending, retainingFiles, retains,
} from '../repo/repo-held.js';
import { isOpen, type Plan, RafError, setPlanNotice, TENU_AILLEURS } from '../plan/plan.js';
import type { Status } from '../plan/plan-types.js';
import { playedDry } from '../plan/plan-dry.js';
import { pendingReplayed, planCommittedNext } from '../plan/plan-uncommitted.js';
import { buildCtx, type EarlyCtx, type Io, planFileIn } from './context.js';
import { passAlreadyClosed, startWouldDropReview } from './passage.js';
import { regleCloture } from '../../scripts/attente-fin-run.mjs';
import { estAvisCritereOuvert, LOT_DEMARRE, LOT_EN_ATTENTE } from '../plan/critere-ouvert-avis.js';
import { refusArguments } from '../plan/arguments-raf.js';
import { lotDemarre } from '../plan/started-elsewhere.js';
import { lotsDuRun } from '../../scripts/fournee-run.mjs';

type Run = (argv: string[], io: Io) => number | Promise<number>;

// Toute commande qui écrit le plan suit la même règle : sinon elle écrit le plan de l'arbre principal pendant qu'un run le tient
// (review, ux, drop, `raf start <lot> && cadence run … --fond` de l'issue #66). demande écrit le registre, commité avec le code.
const DEFERRABLE = new Set(['add', 'note', 'start', 'done', 'drop', 'todo', 'title', 'uses', 'move', 'public', 'apres', 'screen', 'estimate', 'visible', 'maquette', 'ignore', 'docs-ok', 'review', 'ux', 'demande']);
let applying = false;

/** La commande écrit-elle le plan ou le registre ? status, archive et plan ne l'écrivent qu'avec leurs arguments d'écriture. */
export function writesPlan(command: string, c: Pick<EarlyCtx, 'rest' | 'values'>): boolean {
  if (command === 'demande') return isRegistryWrite(c.rest);
  if (command === 'status') return c.rest.length > 0 || !!c.values.back;
  if (command === 'archive') return !c.values['dry-run'];
  if (command === 'config') return c.rest.length === 1 && c.rest[0] !== 'set'; // raf config <lot> [--off] ; cadence config set écrit d'autres dépôts
  if (command === 'plan') return !c.values.propose || !!c.values.apply;
  // raf spec <id> on|off écrit le plan ; spec check|qa (la fiche), green et reseal (le lead, qui commite) non.
  if (command === 'spec') return c.rest.length === 2 && !['check', 'qa', 'green', 'reseal'].includes(c.rest[0]!) && (c.rest[1] === 'on' || c.rest[1] === 'off');
  return DEFERRABLE.has(command);
}

const REGISTRY = '.cadence/demandes/';
/**
 * Les fichiers qu'une écriture touche — le plan, son archive, ses fichiers tenus et ce que `plan.onWrite` régénère ; ou le registre des demandes
 * (`side` 'demande'). Un plan illisible : tout fichier compte (l'écriture reste retenue).
 */
function sideOf(side: 'plan' | 'demande', c: EarlyCtx): (f: string) => boolean {
  if (side === 'demande') return (f) => f.startsWith(REGISTRY);
  try {
    // Ce que la lecture du plan dit sur stderr, la commande le dit elle-même, pas deux fois.
    const ctx = buildCtx({ ...c, command: 'show', io: { ...c.io, notice: () => {}, err: () => {} } });
    const plan = ctx.loadPlan(), file = planFileIn(c.root, ctx.planPath), dir = dirname(file);
    const own = new Set([file, ...plan.files, ...plan.produced]), archive = `${dir === '.' ? '' : `${dir}/`}${ARCHIVE_DIR}/`;
    return (f) => own.has(f) || f.startsWith(archive);
  } catch {
    return () => true;
  }
}

/**
 * Le programme qui retient ces écritures (celles déjà en attente passent avant la nouvelle, dans l'ordre), ou null quand elles peuvent toutes être
 * écrites tout de suite : un cadence run dont le worktree ne touche ni le plan ni le registre qu'elles écrivent (la règle du pre-commit). Une porte
 * retient tout.
 */
function retainedBy(holder: Holder, commands: string[], c: EarlyCtx): Holder | null {
  const files = retainingFiles(holder);
  if (files === null) return holder;
  const sides = [...new Set(commands.map((k) => (k === 'demande' ? 'demande' as const : 'plan' as const)))];
  return sides.every((k) => !retains(files, sideOf(k, c))) ? null : holder;
}

/** Les commandes des écritures en attente (ce qu'elles touchent : le plan ou le registre). */
const commandsOf = (pending: PendingWrite[]) => pending.map((w) => commandOf(w.argv) ?? '');

/**
 * Un start en attente dont le lot a changé d'état entre-temps (démarré par hook.autostart, clos) n'a plus d'objet ;
 * joué, il échouerait et retiendrait toutes les écritures qui le suivent. Rend la ligne qui l'écarte, ou null quand le start est à jouer.
 */
function staleStart(argv: string[], c: EarlyCtx): string | null {
  if (argv[0] !== 'start' || !argv[1]) return null;
  let status: string | undefined;
  try {
    status = buildCtx({ ...c, command: 'start' }).loadPlan().lots().find((l) => l.id === argv[1])?.status;
  } catch {
    return null; // plan illisible : le start joué dira pourquoi
  }
  if (status === 'doing') return `raf start ${argv[1]} sans objet : ${argv[1]} est déjà doing (démarré par un autre chemin) — retiré du plan en attente`;
  if (status === 'done' || status === 'dropped') return `raf start ${argv[1]} écarté : ${argv[1]} est ${status} — retiré du plan en attente`;
  return null;
}

/**
 * Un `raf done <lot>/<tâche>` dont la sous-tâche est déjà close (par le lead, ou par un autre run de correction) n'a plus d'objet ; joué, il
 * échouerait (« déjà done ») et resterait en attente. Rend la ligne qui l'écarte, ou null quand il est à jouer.
 */
function staleTaskDone(argv: string[], c: EarlyCtx): string | null {
  const [lot, task] = argv[0] === 'done' && argv[1] ? argv[1].split('/') : [];
  if (!lot || !task) return null;
  let status: Status | undefined;
  try {
    status = buildCtx({ ...c, command: 'done', io: { ...c.io, notice: () => {}, err: () => {} } }).loadPlan().lots()
      .find((l) => l.id === lot)?.tasks.find((t) => t.id === task)?.status;
  } catch {
    return null;
  }
  return status !== undefined && !isOpen(status) ? `raf done ${argv[1]} sans objet : la sous-tâche est déjà ${status} — retiré du plan en attente` : null;
}

/**
 * Un `raf done <lot>` dont le lot est déjà clos (par le lead, ou par le même done mis en attente par deux runs) n'a plus d'objet ; joué, il échouerait
 * (« déjà done ») et resterait en attente (L1110). Rend la ligne qui l'écarte, ou null quand il est à jouer.
 */
function staleLotDone(argv: string[], w: PendingWrite, c: EarlyCtx): string | null {
  if (argv[0] !== 'done' || !argv[1] || argv[1].includes('/')) return null;
  const plan = freshPlan(c), lot = plan?.lots().find((l) => l.id === argv[1]), status = lot?.status;
  // L1290 : le passage d'un lot récurrent clos entre-temps le laisse `todo`, daté du jour du premier done
  if (plan && lot && !argv.includes('--force') && passAlreadyClosed(plan, c.root, lot, toDay(new Date(w.date)))) {
    return `raf done ${argv[1]} sans objet : son passage est déjà clos (le ${lot.last}) — retiré du plan en attente`;
  }
  if (status === 'done') return `raf done ${argv[1]} sans objet : ${argv[1]} est déjà done — retiré du plan en attente`;
  if (status === 'dropped') return `raf done ${argv[1]} écarté : ${argv[1]} est dropped — retiré du plan en attente`;
  return null;
}

/**
 * Un plan tenu par un autre outil refuse toute écriture de raf, à chaque application : restée en attente, elle y serait pour toujours (le
 * `raf done B62/t1` d'une sous-tâche « prevu » close par un run, L1110). Rend la ligne qui l'écarte en disant de la faire avec l'outil du projet, ou
 * null : un autre refus, ou un plan relu qui n'est plus en lecture seule.
 */
function foreignRefused(argv: string[], refus: string[], c: EarlyCtx): string | null {
  const why = refus.find((l) => l.startsWith('raf: plan en lecture seule : ') && l.includes(TENU_AILLEURS));
  if (!why || freshPlan(c)?.readonly !== true) return null;
  return `raf ${argv.join(' ')} écarté, il ne passera jamais : ${why.replace(/^raf: /, '')} ; retiré du plan en attente`;
}

/**
 * Une écriture mise en attente par une version d'avant L1385 et que raf refuse depuis (un abandon sans raison, un mot en trop) serait refusée à chaque
 * application. Rend la ligne qui l'écarte avec ce qui est à taper, ou null quand elle est à jouer.
 */
function malFormee(argv: string[]): string | null {
  let refus: string | null;
  try {
    const { positionals: [command = '', ...rest], values } = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS_RAF, strict: false });
    refus = refusArguments(command, rest, values);
  } catch {
    return null; // illisible : jouée, elle dira pourquoi
  }
  return refus ? `raf ${argv.join(' ')} écarté, rien n'est écrit au plan, il ne passera jamais : ${refus} — retiré du plan en attente, à retaper` : null;
}

/**
 * Une écriture jouée et commitée par `apply` : son code, son refus (les lignes « raf: »), la raison d'arrêter la suite (commit refusé) ; `ecartee` :
 * un verdict périmé, retiré sans rien écrire ni commiter (L1207).
 */
interface Played { code: number; refus: string[]; halt: string | null; ecartee?: true }
type PlayOne = (argv: string[], w: PendingWrite, later: PendingWrite[]) => Played;

/**
 * `raf done <lot>` refusé pour un lot jamais démarré (todo, l'état « prevu » d'un projet dont les transitions ne mènent pas de là à done) : joués à
 * blanc, `raf start <lot>` puis le done passent-ils ? Alors l'application les joue tous deux (L1110), plutôt que de garder le done refusé à chaque fois.
 * Un done refusé pour une autre raison (revue attendue…) le reste à blanc : rien n'est démarré.
 */
function startsFirst(argv: string[], c: EarlyCtx, run: Run): boolean {
  const lot = argv[0] === 'done' && argv[1] && !argv[1].includes('/') ? argv[1] : null;
  const plan = lot ? freshPlan(c) : null;
  if (!lot || !plan || plan.readonly || plan.lots().find((l) => l.id === lot)?.status !== 'todo') return false;
  if (startWouldDropReview(plan, c.root, lot)) return false;
  const quiet: Io = { ...c.io, out: () => {}, err: () => {}, notice: () => {} };
  let ok = false;
  try {
    playedDry(() => {
      ok = run(['start', lot], quiet) === 0 && run(argv, quiet) === 0;
    });
  } catch {
    ok = false;
  } finally {
    setPlanNotice(c.io.err);
  }
  return ok;
}

/**
 * Joue `raf start <lot>` puis le `raf done <lot>` en attente, chacun commité (L1110). Le start refusé, ou son commit : le done reste en attente avec
 * sa raison (et, commit refusé, la suite attend aussi) ; le done refusé après le start : il reste en attente, le lot dit doing — rejoué, il passe
 * comme celui d'un lot démarré.
 */
function startThenDone(argv: string[], refus: string[], playOne: PlayOne, at: { w: PendingWrite; later: PendingWrite[] }, c: EarlyCtx):
  number | string | { echec: string; stop?: string } {
  const { w, later } = at, lot = argv[1]!, first = refus.map((l) => l.replace(/^raf: /, '')).join(' ; ');
  const start = playOne(['start', lot], { date: w.date, tenu: w.tenu, argv: ['start', lot] }, later);
  if (start.code !== 0) return { echec: `${first} ; raf start ${lot} joué d'abord, refusé : ${start.refus.map((l) => l.replace(/^raf: /, '')).join(' ; ') || `code ${start.code}`}` };
  if (start.halt) return { echec: `${first} ; raf start ${lot} joué d'abord (${lot} est doing), mais ${start.halt} — raf done ${lot} pas joué`, stop: start.halt };
  c.io.out(`raf done ${argv.slice(1).join(' ')} : ${lot} jamais démarré (todo), ${first} — raf start ${lot} joué et commité d'abord, puis le done (L1110)`);
  const done = playOne(argv, w, later);
  if (done.code !== 0) return { echec: `${done.refus.map((l) => l.replace(/^raf: /, '')).join(' ; ') || `code ${done.code}`} (raf start ${lot} joué et commité avant lui : ${lot} est doing)` };
  return done.halt ?? 0;
}

/** Le gabarit `plan.commit` du projet, ou undefined (le message par défaut) ; un cadence.yaml illisible ne bloque pas l'application. */
function planCommitTemplate(c: EarlyCtx): string | undefined {
  try {
    return buildCtx({ ...c, command: 'show', io: { ...c.io, notice: () => {}, err: () => {} } }).planConfig?.commit;
  } catch {
    return undefined;
  }
}

/** Le plan relu sur le disque, sans les lignes de chargement ; null s'il est illisible (l'écriture jouée le dira). */
function freshPlan(c: EarlyCtx): Plan | null {
  try {
    return buildCtx({ ...c, command: 'show', io: { ...c.io, notice: () => {}, err: () => {} } }).loadPlan();
  } catch {
    return null;
  }
}

/**
 * Joue une écriture de l'attente ; un verdict (raf review, raf ux) garde l'instant où il a été tapé (verdictQueuedAt, L1140 r2). Un verdict périmé ne
 * passera jamais — resté en attente, cadence run le relisait comme la dernière revue du lot : il est écarté (ECARTEE, rien d'écrit), sa raison dite.
 */
function playVerdict<T>(w: PendingWrite, outs: string[], errs: string[], play: () => T): T | typeof ECARTEE {
  verdictQueuedAt(typeof w.date === 'string' && w.date ? new Date(w.date) : null);
  try {
    const code = play(), perime = errs.find((l) => l.startsWith(`raf: ${VERDICT_PERIME}`));
    if (code === 0 || !perime) return code;
    outs.push(`raf ${w.argv.join(' ')} écarté : ${perime.replace(/^raf: /, '')} — retiré du plan en attente`);
    return ECARTEE;
  } finally {
    verdictQueuedAt(null);
  }
}

/**
 * Joue les écritures en attente avec `run` (des commandes synchrones : add, note, start, done, review, ux, demande) ;
 * un start sans objet est retiré sans être joué. Les entrées du registre qu'elles créent ou modifient sont commitées ;
 * chaque écriture jouée est commitée aussitôt, plan et registre, au message habituel de raf — un commit refusé arrête
 * l'application là, les suivantes restent en attente.
 */
function apply(c: EarlyCtx, run: Run, first: PendingWrite[] = []): number {
  const commits = writeCommitter(c.root, () => freshPlan(c), planCommitTemplate(c));
  // Joue une écriture et la commite (rien n'est commité si elle échoue) ; ce qu'elle dit passe tout de suite, sauf son refus, gardé pour la ligne de fin.
  const playOne: PlayOne = (argv, w, later) => {
    const before = commits.before();
    const errs: string[] = [], outs: string[] = [];
    const raw = playVerdict(w, outs, errs, () => run(argv, { ...c.io, out: (l) => outs.push(l), err: (l) => errs.push(l) }));
    const ecartee = raw === ECARTEE, code = ecartee ? 0 : typeof raw === 'number' ? raw : 1;
    // Un add qui reçoit un autre id que celui annoncé à la mise en attente le dit en tête (L828).
    if (code === 0) {
      const moved = renumbered(w, outs);
      if (moved) c.io.out(moved);
    }
    for (const l of outs) c.io.out(l);
    // L1044 : l'avis de critère ouvert d'un start joué ici est dit, sinon le lot passerait à doing sans qu'il soit jamais montré.
    if (code === 0) errs.filter(estAvisCritereOuvert).forEach((l) => c.io.err(l));
    // Un new renuméroté emmène les écritures en attente qui visaient son D-n réservé.
    for (const l of carryRenumbered(later)) c.io.out(l);
    // Les avertissements (cadence.yaml à migrer…) ne sont pas l'échec : la ligne « raf: » du refus seule, quand il y en a une.
    const refus = errs.some((l) => l.startsWith('raf: ')) ? errs.filter((l) => l.startsWith('raf: ')) : errs;
    if (code !== 0) return { code, refus, halt: null };
    if (ecartee) return { code, refus, halt: null, ecartee };
    const { lines, halt } = commits.commit(argv, before);
    for (const l of lines) c.io.out(l);
    return { code, refus, halt };
  };
  applying = true;
  registryCommittedNext(true);
  planCommittedNext(true);
  try {
    return applyPending(c.root, (argv, later, w) => {
      const stale = malFormee(argv) ?? staleStart(argv, c) ?? staleTaskDone(argv, c) ?? staleLotDone(argv, w, c);
      if (stale) {
        c.io.out(stale);
        return ECARTEE;
      }
      const played = playOne(argv, w, later);
      if (played.code !== 0) {
        const foreign = foreignRefused(argv, played.refus, c);
        if (foreign) {
          c.io.out(foreign);
          return ECARTEE;
        }
        if (startsFirst(argv, c, run)) return startThenDone(argv, played.refus, playOne, { w, later }, c);
        return { echec: played.refus.map((l) => l.replace(/^raf: /, '')).join(' ; ') || `code ${played.code}` };
      }
      return played.ecartee ? ECARTEE : played.halt ?? 0;
    }, c.io.out, { doneNote: () => commits.leadDirt ?? 'chacune commitée', first, retained: retainedByFailedNew });
  } finally {
    registryCommittedNext(false);
    planCommittedNext(false);
    applying = false;
  }
}

/**
 * Le done d'un lot que porte le run qui tient le dépôt, refusé pour ses sous-tâches ouvertes, est accepté dans l'attente : le run
 * clôt en s'intégrant celles que sa demande nomme et qu'un de ses commits déclare faites (L1083), avant que l'attente se joue. Rend les `raf done <lot>/<tâche>` à jouer à blanc avant
 * lui ; [] pour toute autre écriture.
 */
function closedByRun(argv: string[], c: EarlyCtx, holder: Holder): string[][] {
  if (holder.kind !== 'run' || !holder.lot || argv[0] !== 'done' || !lotsDuRun(holder).includes(argv[1]!)) return [];
  const lot = freshPlan(c)?.lots().find((l) => l.id === argv[1]);
  return (lot?.tasks ?? []).filter((t) => isOpen(t.status)).map((t) => ['done', `${argv[1]}/${t.id}`]);
}

/**
 * L'écriture est jouée à blanc, après celles déjà en attente et dans leur ordre, sur le plan gardé en mémoire (rien n'est
 * sauvé). Refusée là, elle l'est tout de suite : jouée plus tard, elle échouerait et resterait en attente. Elle est jouée par passes comme
 * à l'application (playUntilStuck) : une écriture qui échoue est rejouée après les autres, et l'écriture n'est refusée que si elle échoue encore à la
 * dernière passe. La cause finit la ligne : la commande qu'elle conseille se colle jusqu'au bout. Un start sans objet est sauté ; le registre des
 * demandes (raf demande) a son propre contrôle. Rend la ligne qui dit une sous-tâche laissée au run (closedByRun), ou ''.
 */
function checkPlayed(argv: string[], c: EarlyCtx, run: Run, holder: Holder): { note: string; prevu?: string; avis: string[] } {
  const errs: string[] = [], outs: string[] = [];
  let avis: string[] = [];
  let playing: string[] | null = null;
  const io: Io = { ...c.io, out: (l) => { if (playing === argv) outs.push(l); }, err: (l) => errs.push(l), notice: () => {} };
  const quiet = { ...c, io };
  const byRun = closedByRun(argv, c, holder);
  const write = (a: string[]): PendingWrite => ({ date: '', tenu: '', argv: a });
  const mine = write(argv);
  applying = true;
  try {
    playedDry(() => {
      const pending = readPending(c.root).filter((w) => commandOf(w.argv) !== 'demande' && !staleStart(w.argv, quiet));
      const { failed } = playUntilStuck([...byRun.map(write), ...pending, mine], (a) => {
        errs.length = 0;
        outs.length = 0;
        playing = a;
        pendingReplayed(a !== argv);
        const code = run(a, io); // les écritures du plan sont synchrones
        playing = null;
        // L1044 : l'avis de critère ouvert de l'écriture mise en attente, dit tout de suite (le lead est là, l'application viendra plus tard).
        // Joué à blanc, le start n'a rien démarré : l'avis le dit en attente, pas « passé à doing ».
        if (a === argv && (typeof code !== 'number' || code === 0)) avis = errs.filter(estAvisCritereOuvert).map((l) => l.replace(LOT_DEMARRE, LOT_EN_ATTENTE));
        return typeof code !== 'number' || code === 0 ? 0 : { echec: errs.map((l) => l.replace(/^raf: /, '')).join(' ; ') || `raf ${a[0]} échouerait (code ${code})` };
      });
      if (failed.has(mine)) throw new RafError(`refusé avant la mise en attente, rien n'y est ajouté : ${failed.get(mine)!}`);
    });
  } finally {
    applying = false;
    pendingReplayed(false);
    setPlanNotice(c.io.err);
  }
  // Revue L1083 r4 : la règle est dite par le module qui l'applique (regleCloture), plus par un texte écrit ici.
  const note = byRun.length ? `${holder.label} porte ${argv[1]} : ${regleCloture(byRun.map((a) => a[1]!))} ; sinon raf done ${argv[1]} restera en attente, dit à la fin du run (L982)` : '';
  const prevu = commandOf(argv) === 'add' && !argv.some((a) => a === '--id' || a.startsWith('--id=')) ? outs.at(-1) : undefined;
  return prevu === undefined ? { note, avis } : { note, prevu, avis };
}

/** La commande d'un argv tel que raf l'a reçu, lu avec sa table d'options : `--json add "x"` est un add (revue L1100), `note L1 add` une note. */
function commandOf(argv: string[]): string | undefined {
  try {
    return parseArgs({ args: argv, allowPositionals: true, options: OPTIONS_RAF, strict: false }).positionals[0];
  } catch {
    return argv[0];
  }
}

/**
 * Un `raf add` mis en attente reçoit son id à l'application, pas à la mise en attente : la ligne qui annonce l'id prévu, et ne pas le
 * citer dans un message de commit avant l'application (L828).
 */
const announced = (prevu: string): string => `id prévu : ${prevu}, attribué à l'application — une écriture jouée avant peut le prendre, l'application le dit alors en tête`;

/** L'add joué reçoit un autre id que celui annoncé à la mise en attente : la ligne qui le dit, ou null (L828). */
function renumbered(w: PendingWrite, outs: string[]): string | null {
  const got = outs.at(-1);
  if (commandOf(w.argv) !== 'add' || w.prevu === undefined || got === undefined || got === w.prevu) return null;
  return `⚠ raf add : ${got} créé, et non ${w.prevu} annoncé à la mise en attente (une écriture jouée avant a pris ${w.prevu}) — corriger tout message ou note qui cite ${w.prevu} pour ce lot`;
}

/**
 * Avant la mise en attente : une écriture invalide est refusée tout de suite, elle ne bloquerait plus à l'application les écritures
 * qui la suivent ; une revue fige ce qu'elle a relu (le dernier commit du lot et des dépôts voisins), rend les options qui le disent.
 */
function checked(command: string, argv: string[], c: EarlyCtx, run: Run, holder: Holder): { args: string[]; note: string; prevu?: string; avis: string[] } {
  if (command === 'demande') {
    checkRegistryWrite(c);
    return { args: [], note: '', avis: [] };
  }
  // Joué à blanc, un second start du même lot dirait « déjà doing » : le message nomme l'attente, où est le premier.
  if (command === 'start' && c.rest[0] && readPending(c.root).some((w) => lotDemarre(w.argv) === c.rest[0])) throw new RafError(`${c.rest[0]} : raf start déjà en attente (raf attente le montre)`);
  const played = checkPlayed(argv, c, run, holder);
  if (command !== 'review' || c.rest[0] === 'enable') return { args: [], ...played };
  return { args: seenArgs(reviewedAt(buildCtx({ ...c, command }).loadPlan(), c.root, c.rest[0]!)), ...played };
}

/** Les options que seule la mise en attente écrit : --vu et --vu-depot d'une revue, --id et --jour d'un raf demande new. */
function refuseInternalOptions(command: string, c: EarlyCtx): void {
  // --lot et --precision n'appartiennent qu'à raf demande new ; ailleurs, une option inconnue (raf add --lot serait sinon ignoré en silence).
  for (const k of ['lot', 'precision'] as const) {
    if (c.values[k] !== undefined && !(command === 'demande' && c.rest[0] === 'new')) throw new RafError(`option inconnue : --${k} (seul raf demande new la lit) — raf ${command} ne la lit pas`);
  }
  // --note n'appartient qu'à raf add : raf done L1 --note "x" l'ignorerait, et la note serait crue écrite.
  if (c.values.note !== undefined && command !== 'add') throw new RafError(`option inconnue : --note (seul raf add la lit) — raf ${command} ne la lit pas ; une note : raf note <lot> "texte"`);
  if (c.values['sous-taches'] !== undefined && !(command === 'attente' && c.rest[0] === 'appliquer')) {
    throw new RafError('--sous-taches est réservé à raf attente appliquer : un cadence run de correction intégré y nomme les sous-tâches qu\'il clôt (L982)');
  }
  if (applying) return;
  if (c.values.vu !== undefined || c.values['vu-depot']) throw new RafError('--vu et --vu-depot sont réservés au plan en attente : la mise en attente d\'une revue les écrit, raf attente appliquer les lit');
  if (c.values.marquer !== undefined) throw new RafError('--marquer est réservé au plan en attente : une livraison sous une porte y met le marquage livré, raf attente appliquer le lit');
  if (c.values.articles !== undefined) throw new RafError('--articles est réservé au plan en attente : une livraison sous une porte y met l\'article à rafraîchir, raf attente appliquer le lit');
  refuseDayOption(command, c);
}

/**
 * --jour n'existe que pour raf demande new, où la mise en attente l'écrit, et pour cadence inspect (le jour de runs inspecté) ; ailleurs, c'est une
 * option inconnue.
 */
function refuseDayOption(command: string, c: EarlyCtx): void {
  if (command !== 'demande' && command !== 'inspect' && c.values.jour !== undefined) throw new RafError(`option inconnue : --jour (interne à raf demande new) — raf ${command} ne la lit pas`);
  if (command === 'demande' && (c.values.jour !== undefined || c.values.id !== undefined)) {
    throw new RafError('--id et --jour de raf demande new sont réservés au plan en attente : la mise en attente les écrit (le D-n réservé, le jour de la demande), raf attente appliquer les lit');
  }
}

/** Met l'écriture en attente (raf demande new y réserve son D-n) ; rend la ligne qui le dit, et ce que le run qui tient le dépôt doit clore. */
function deferred(command: string, argv: string[], c: EarlyCtx, holder: Holder, run: Run): string {
  if (command === 'demande' && c.rest[0] === 'new') return deferNewDemande(c, holder);
  const { args, note, prevu, avis } = checked(command, argv, c, run, holder);
  avis.forEach((l) => c.io.err(l));
  const notes = [note, prevu === undefined ? '' : announced(prevu)].filter(Boolean);
  return `${deferPlanWrite(c.root, holder, [...argv, ...args], c.io.now(), prevu)}${notes.map((n) => `\n  ${n}`).join('')}`;
}

/**
 * Une écriture du plan sur une branche tenue va dans le plan en attente (rend 0) ; sur une branche libre, l'attente laissée par un programme
 * qui ne l'a pas appliquée (arrêté en route) passe d'abord, puis la commande suit (rend null).
 */
export function heldPlanWrite(command: string, argv: string[], c: EarlyCtx, run: Run): number | null {
  refuseInternalOptions(command, c);
  if (!writesPlan(command, c) || applying || c.values.help) return null;
  let holder;
  try {
    holder = holderHere(c.root);
  } catch {
    return null; // hors d'un dépôt git : rien ne peut le tenir
  }
  const pending = readPending(c.root);
  // Un run qui ne touche ni le plan ni le registre ne retient plus l'écriture ; l'attente déjà là passe d'abord, si elle aussi peut passer.
  if (holder && retainedBy(holder, [...commandsOf(pending), command], c)) {
    c.io.out(deferred(command, argv, c, holder, run));
    return 0;
  }
  if (holder) {
    c.io.err(`raf: la branche ${holder.branch} est tenue par ${holder.label} (pid ${holder.pid}), mais son worktree ne touche pas ce que raf ${command} écrit : `
      + 'écrit tout de suite (L893), le run se rebase sur son commit');
  }
  if (pending.length > 0) apply(c, run);
  return null;
}

/**
 * Le marquage livré (`delivered:`) d'une livraison faite pendant qu'une porte, ou un run qui touche le plan, tient le dépôt va dans
 * le plan en attente (`raf deliver --marquer …`), et de même le lot de l'article à rafraîchir (`--articles`) ; rend la ligne qui le dit, ou null
 * quand il s'écrit tout de suite (rejoué par l'attente, dépôt libre).
 */
export function deferredMark(c: EarlyCtx, ids: string[], sha: string, option: '--marquer' | '--articles' = '--marquer'): string | null {
  return deferredArgv(c, ['deliver', option, ids.join(','), '--sha', sha, '--jour', c.today]);
}

/**
 * Le `raf start <lot>` de `cadence local start` (le lot passe à doing) suit la même règle que raf start : mis en attente quand une porte, ou un run
 * qui touche le plan, tient le dépôt ; rend la ligne qui le dit, ou null quand il s'écrit tout de suite.
 */
export const deferredStart = (c: EarlyCtx, lot: string): string | null => deferredArgv(c, ['start', lot]);

/** L'écriture `argv` (une commande de raf qui écrit le plan) mise en attente si le dépôt la retient ; null quand elle s'écrit tout de suite. */
function deferredArgv(c: EarlyCtx, argv: string[]): string | null {
  if (applying) return null;
  let holder;
  try {
    holder = holderHere(c.root);
  } catch {
    return null;
  }
  if (!holder || !retainedBy(holder, [...commandsOf(readPending(c.root)), commandOf(argv) ?? ''], c)) return null;
  return deferPlanWrite(c.root, holder, argv, c.io.now());
}

/** raf attente : les écritures en attente ; raf attente appliquer : les joue (refusé tant que la branche est tenue). */
export function cmdAttente(c: EarlyCtx, run: Run): number {
  const { rest, root, io } = c;
  if (rest.length > 1 || (rest[0] !== undefined && rest[0] !== 'appliquer')) throw new RafError('usage : raf attente [appliquer]');
  const all = readPending(root);
  if (rest[0] === undefined) {
    if (all.length === 0) io.out(`rien en attente (${PENDING_PLAN} absent)`);
    for (const w of all) io.out(`${w.date.slice(0, 16).replace('T', ' ')}  raf ${w.argv.join(' ')}  (tenu par ${w.tenu})`);
    return 0;
  }
  const first = tasksClosed(c);
  const holder = holderHere(root);
  if (holder && retainedBy(holder, [...commandsOf(all), ...commandsOf(first)], c)) {
    // Les sous-tâches closes par un run passent dans l'attente du programme qui tient le dépôt, plutôt que d'être perdues avec le refus.
    for (const w of first) io.out(deferPlanWrite(root, holder, w.argv, io.now()));
    throw new RafError(`attente appliquer refusé : la branche ${holder.branch} est encore tenue par ${holder.label} (pid ${holder.pid}) — il l'appliquera en rendant le dépôt`);
  }
  if (all.length === 0 && first.length === 0) {
    io.out('rien en attente');
    return 0;
  }
  return apply(c, run, first);
}

/** `--sous-taches L1/t1,L1/t2` (écrit par cadence run seul), les `raf done` des sous-tâches traitées par un run de correction intégré. */
function tasksClosed(c: EarlyCtx): PendingWrite[] {
  const v = c.values['sous-taches'];
  if (v === undefined) return [];
  const ids = String(v).split(',').map((s) => s.trim()).filter(Boolean);
  const bad = ids.find((id) => !/^[^/\s]+\/[^/\s]+$/.test(id));
  if (bad !== undefined || ids.length === 0) throw new RafError(`--sous-taches attend <lot>/<tâche>[,…] : ${bad ?? 'liste vide'}`);
  const date = c.io.now().toISOString();
  return ids.map((id) => ({ date, tenu: 'cadence run (sous-tâche traitée)', argv: ['done', id] }));
}
