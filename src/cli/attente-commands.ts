// Le plan en attente (L695, D-9) : toute écriture de raf (L722, L779 pour start, L893 pour drop, todo, status…) sur une branche tenue par un programme, puis
// `raf attente [appliquer]` ; L893 : sous un cadence run dont le worktree ne touche pas ce qu'elle écrit, elle passe tout de suite.
import { carryRenumbered, checkRegistryWrite, deferNewDemande, isRegistryWrite, registryCommittedNext, retainedByFailedNew } from './demande-commands.js';
import { writeCommitter } from './attente-commit.js';
import { reviewedAt, seenArgs } from './gates.js';
import { dirname } from 'node:path';
import { ARCHIVE_DIR } from '../archive.js';
import { applyPending, deferPlanWrite, type Holder, holderHere, PENDING_PLAN, type PendingWrite, playUntilStuck, readPending, retainingFiles, retains } from '../repo-held.js';
import { isOpen, type Plan, RafError, setPlanNotice } from '../plan.js';
import type { Status } from '../plan-types.js';
import { playedDry } from '../plan-dry.js';
import { buildCtx, type EarlyCtx, type Io, planFileIn } from './context.js';

type Run = (argv: string[], io: Io) => number | Promise<number>;

// L722 : review et ux écrivaient le plan de l'arbre principal pendant qu'un run le tenait ; demande écrit le registre, commité avec le code.
// L779 (issue #66) : `raf start <lot> && cadence run … --fond` écrivait le plan de l'arbre principal pendant qu'un autre run le tenait.
// L893 (absorbe L825, L948) : drop écrivait le plan pendant un run alors que add était mis en attente ; toute commande qui écrit le plan suit la même règle.
const DEFERRABLE = new Set(['add', 'note', 'start', 'done', 'drop', 'todo', 'did', 'title', 'uses', 'move', 'public', 'apres', 'screen', 'estimate', 'visible', 'ignore', 'docs-ok', 'review', 'ux', 'demande']);
let applying = false;

/** L893 : la commande écrit-elle le plan ou le registre ? status, archive et plan ne l'écrivent qu'avec leurs arguments d'écriture. */
export function writesPlan(command: string, c: Pick<EarlyCtx, 'rest' | 'values'>): boolean {
  if (command === 'demande') return isRegistryWrite(c.rest);
  if (command === 'status') return c.rest.length > 0 || !!c.values.back;
  if (command === 'archive') return !c.values['dry-run'];
  if (command === 'plan') return !c.values.propose || !!c.values.apply;
  // Revue L893 r1 (M1) : raf spec <id> on|off écrit le plan ; spec check|qa (la fiche), green et reseal (le lead, qui commite) non.
  if (command === 'spec') return c.rest.length === 2 && !['check', 'qa', 'green', 'reseal'].includes(c.rest[0]!) && (c.rest[1] === 'on' || c.rest[1] === 'off');
  return DEFERRABLE.has(command);
}

const REGISTRY = '.cadence/demandes/';
/**
 * L893 : les fichiers qu'une écriture touche — le plan, son archive, ses fichiers tenus et ce que `plan.onWrite` régénère ; ou le registre des demandes
 * (`side` 'demande'). Un plan illisible : tout fichier compte (l'écriture reste retenue).
 */
function sideOf(side: 'plan' | 'demande', c: EarlyCtx): (f: string) => boolean {
  if (side === 'demande') return (f) => f.startsWith(REGISTRY);
  try {
    // La ligne d'un plan hérité est dite par la commande elle-même, pas deux fois.
    const ctx = buildCtx({ ...c, command: 'show', io: { ...c.io, notice: () => {}, err: () => {} } });
    const plan = ctx.loadPlan(), file = planFileIn(c.root, ctx.planPath), dir = dirname(file);
    const own = new Set([file, ...plan.files, ...plan.produced]), archive = `${dir === '.' ? '' : `${dir}/`}${ARCHIVE_DIR}/`;
    return (f) => own.has(f) || f.startsWith(archive) || f.startsWith('docs/plan/');
  } catch {
    return () => true;
  }
}

/**
 * L893 : le programme qui retient ces écritures (celles déjà en attente passent avant la nouvelle, dans l'ordre), ou null quand elles peuvent toutes être
 * écrites tout de suite : un cadence run dont le worktree ne touche ni le plan ni le registre qu'elles écrivent (la règle du pre-commit, L796). Une porte retient tout.
 */
function retainedBy(holder: Holder, commands: string[], c: EarlyCtx): Holder | null {
  const files = retainingFiles(holder);
  if (files === null) return holder;
  const sides = [...new Set(commands.map((k) => (k === 'demande' ? 'demande' as const : 'plan' as const)))];
  return sides.every((k) => !retains(files, sideOf(k, c))) ? null : holder;
}

/** Les commandes des écritures en attente (ce qu'elles touchent : le plan ou le registre). */
const commandsOf = (pending: PendingWrite[]) => pending.map((w) => w.argv[0] ?? '');

/**
 * Revue L779 r1 : un start en attente dont le lot a changé d'état entre-temps (démarré par orchestrate ou hook.autostart, clos) n'a plus d'objet ;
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
 * L982 : un `raf done <lot>/<tâche>` dont la sous-tâche est déjà close (par le lead, ou par un autre run de correction) n'a plus d'objet ; joué, il
 * échouerait (« déjà done ») et resterait en attente. Rend la ligne qui l'écarte, ou null quand il est à jouer.
 */
function staleTaskDone(argv: string[], c: EarlyCtx): string | null {
  const [lot, task] = argv[0] === 'done' && argv[1] ? argv[1].split('/') : [];
  if (!lot || !task) return null;
  let status: Status | undefined;
  try {
    status = buildCtx({ ...c, command: 'done', io: { ...c.io, notice: () => {}, err: () => {} } }).loadPlan().lots().find((l) => l.id === lot)?.tasks.find((t) => t.id === task)?.status;
  } catch {
    return null;
  }
  return status !== undefined && !isOpen(status) ? `raf done ${argv[1]} sans objet : la sous-tâche est déjà ${status} — retiré du plan en attente` : null;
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
 * Joue les écritures en attente avec `run` (des commandes synchrones : add, note, start, done, review, ux, demande) ; un start sans objet est retiré sans être joué.
 * L910 : les entrées du registre qu'elles créent ou modifient sont commitées ; L894 : chaque écriture jouée est commitée aussitôt, plan et registre, au message
 * habituel de raf — un commit refusé arrête l'application là, les suivantes restent en attente.
 */
function apply(c: EarlyCtx, run: Run, first: PendingWrite[] = []): number {
  const commits = writeCommitter(c.root, () => freshPlan(c), planCommitTemplate(c));
  applying = true;
  registryCommittedNext(true);
  try {
    return applyPending(c.root, (argv, later) => {
      const stale = staleStart(argv, c) ?? staleTaskDone(argv, c);
      if (stale) {
        c.io.out(stale);
        return 0;
      }
      const before = commits.before();
      // L982 : l'erreur de l'écriture est gardée pour la ligne de fin, qui la dit avec l'écriture restée en attente.
      const errs: string[] = [];
      const code = run(argv, { ...c.io, err: (l) => errs.push(l) });
      // Revue L841 r1 : un new renuméroté emmène les écritures en attente qui visaient son D-n réservé.
      for (const l of carryRenumbered(later)) c.io.out(l);
      // Les avertissements (cadence.yaml à migrer…) ne sont pas l'échec : la ligne « raf: » du refus seule, quand il y en a une.
      const refus = errs.some((l) => l.startsWith('raf: ')) ? errs.filter((l) => l.startsWith('raf: ')) : errs;
      if (code !== 0) return { echec: refus.map((l) => l.replace(/^raf: /, '')).join(' ; ') || `code ${typeof code === 'number' ? code : 1}` };
      const { lines, halt } = commits.commit(argv, before);
      for (const l of lines) c.io.out(l);
      return halt ?? 0;
    }, c.io.out, { doneNote: () => commits.leadDirt ?? 'chacune commitée', first, retained: retainedByFailedNew });
  } finally {
    registryCommittedNext(false);
    applying = false;
  }
}

/**
 * Revue L982 r1 (note 5) : le done du lot que porte le run qui tient le dépôt, refusé pour ses sous-tâches ouvertes, est accepté dans l'attente : le run
 * clôt en s'intégrant celles que sa demande ou ses commits citent, avant que l'attente se joue. Rend les `raf done <lot>/<tâche>` à jouer à blanc avant
 * lui ; [] pour toute autre écriture.
 */
function closedByRun(argv: string[], c: EarlyCtx, holder: Holder): string[][] {
  if (holder.kind !== 'run' || !holder.lot || argv[0] !== 'done' || argv[1] !== holder.lot) return [];
  const lot = freshPlan(c)?.lots().find((l) => l.id === holder.lot);
  return (lot?.tasks ?? []).filter((t) => isOpen(t.status)).map((t) => ['done', `${holder.lot}/${t.id}`]);
}

/**
 * Revue L893 r1 (M2) : l'écriture est jouée à blanc, après celles déjà en attente et dans leur ordre, sur le plan gardé en mémoire (rien n'est
 * sauvé). Refusée là, elle l'est tout de suite : jouée plus tard, elle échouerait et resterait en attente. Revue L982 r1 (m4) : jouée par passes comme
 * à l'application (playUntilStuck) : une écriture qui échoue est rejouée après les autres, et l'écriture n'est refusée que si elle échoue encore à la
 * dernière passe. Un start sans objet est sauté ; le registre des demandes (raf demande) a son propre contrôle. Rend la ligne qui dit une sous-tâche
 * laissée au run (closedByRun), ou ''.
 */
function checkPlayed(argv: string[], c: EarlyCtx, run: Run, holder: Holder): string {
  const errs: string[] = [];
  const io: Io = { ...c.io, out: () => {}, err: (l) => errs.push(l), notice: () => {} };
  const quiet = { ...c, io };
  const byRun = closedByRun(argv, c, holder);
  const write = (a: string[]): PendingWrite => ({ date: '', tenu: '', argv: a });
  const mine = write(argv);
  applying = true;
  try {
    playedDry(() => {
      const pending = readPending(c.root).filter((w) => w.argv[0] !== 'demande' && !staleStart(w.argv, quiet));
      const { failed } = playUntilStuck([...byRun.map(write), ...pending, mine], (a) => {
        errs.length = 0;
        const code = run(a, io); // les écritures du plan sont synchrones
        return typeof code !== 'number' || code === 0 ? 0 : { echec: errs.map((l) => l.replace(/^raf: /, '')).join(' ; ') || `raf ${a[0]} échouerait (code ${code})` };
      });
      if (failed.has(mine)) throw new RafError(`${failed.get(mine)!} — refusé avant la mise en attente, rien n'y est ajouté`);
    });
  } finally {
    applying = false;
    setPlanNotice(c.io.err);
  }
  return byRun.length ? `${holder.label} porte ${holder.lot} : ${byRun.map((a) => a[1]).join(', ')} ${byRun.length > 1 ? 'sont closes' : 'est close'} s'il s'intègre en la citant `
    + `(demande ou commit) ; sinon raf done ${holder.lot} restera en attente, dit à la fin du run (L982)` : '';
}

/**
 * Avant la mise en attente (revue L722 r1, L893 r1) : une écriture invalide est refusée tout de suite, elle ne bloquerait plus à l'application les écritures
 * qui la suivent ; une revue fige ce qu'elle a relu (le dernier commit du lot et des dépôts voisins), rend les options qui le disent.
 */
function checked(command: string, argv: string[], c: EarlyCtx, run: Run, holder: Holder): { args: string[]; note: string } {
  if (command === 'demande') {
    checkRegistryWrite(c);
    return { args: [], note: '' };
  }
  // Joué à blanc, un second start du même lot dirait « déjà doing » : le message nomme l'attente, où est le premier.
  if (command === 'start' && readPending(c.root).some((w) => w.argv[0] === 'start' && w.argv[1] === c.rest[0])) throw new RafError(`${c.rest[0]} : raf start déjà en attente (raf attente le montre)`);
  const note = checkPlayed(argv, c, run, holder);
  if (command !== 'review' || c.rest[0] === 'enable') return { args: [], note };
  return { args: seenArgs(reviewedAt(buildCtx({ ...c, command }).loadPlan(), c.root, c.rest[0]!)), note };
}

/** Les options que seule la mise en attente écrit : --vu et --vu-depot d'une revue (L722), --id et --jour d'un raf demande new (L841). */
function refuseInternalOptions(command: string, c: EarlyCtx): void {
  // L910 : --lot et --precision n'appartiennent qu'à raf demande new ; ailleurs, une option inconnue (raf add --lot serait sinon ignoré en silence).
  for (const k of ['lot', 'precision'] as const) {
    if (c.values[k] !== undefined && !(command === 'demande' && c.rest[0] === 'new')) throw new RafError(`option inconnue : --${k} (seul raf demande new la lit) — raf ${command} ne la lit pas`);
  }
  if (c.values['sous-taches'] !== undefined && !(command === 'attente' && c.rest[0] === 'appliquer')) {
    throw new RafError('--sous-taches est réservé à raf attente appliquer : un cadence run de correction intégré y nomme les sous-tâches qu\'il clôt (L982)');
  }
  if (applying) return;
  if (c.values.vu !== undefined || c.values['vu-depot']) throw new RafError('--vu et --vu-depot sont réservés au plan en attente : la mise en attente d\'une revue les écrit, raf attente appliquer les lit');
  if (c.values.marquer !== undefined) throw new RafError('--marquer est réservé au plan en attente : une livraison sous une porte y met le marquage livré, raf attente appliquer le lit');
  if (c.values.articles !== undefined) throw new RafError('--articles est réservé au plan en attente : une livraison sous une porte y met l\'article à rafraîchir, raf attente appliquer le lit');
  refuseDayOption(command, c);
}

/** Revue L841 r1 : --jour n'existe que pour raf demande new, où la mise en attente l'écrit, et, depuis L854, pour cadence inspect (le jour de runs inspecté) ; ailleurs, c'est une option inconnue. */
function refuseDayOption(command: string, c: EarlyCtx): void {
  if (command !== 'demande' && command !== 'inspect' && c.values.jour !== undefined) throw new RafError(`option inconnue : --jour (interne à raf demande new) — raf ${command} ne la lit pas`);
  if (command === 'demande' && (c.values.jour !== undefined || c.values.id !== undefined)) {
    throw new RafError('--id et --jour de raf demande new sont réservés au plan en attente : la mise en attente les écrit (le D-n réservé, le jour de la demande), raf attente appliquer les lit');
  }
}

/** Met l'écriture en attente (L841 : raf demande new y réserve son D-n) ; rend la ligne qui le dit (L982 r1 : et ce que le run qui tient le dépôt doit clore). */
function deferred(command: string, argv: string[], c: EarlyCtx, holder: Holder, run: Run): string {
  if (command === 'demande' && c.rest[0] === 'new') return deferNewDemande(c, holder);
  const { args, note } = checked(command, argv, c, run, holder);
  return `${deferPlanWrite(c.root, holder, [...argv, ...args], c.io.now())}${note ? `\n  ${note}` : ''}`;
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
  // L893 : un run qui ne touche ni le plan ni le registre ne retient plus l'écriture ; l'attente déjà là passe d'abord, si elle aussi peut passer.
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
 * Revue L893 r1 (M1) : le marquage livré (`delivered:`) d'une livraison faite pendant qu'une porte, ou un run qui touche le plan, tient le dépôt va dans
 * le plan en attente (`raf deliver --marquer …`), et de même le lot de l'article à rafraîchir (`--articles`, revue r2 M3) ; rend la ligne qui le dit, ou null quand il s'écrit tout de suite (rejoué par l'attente, dépôt libre).
 */
export function deferredMark(c: EarlyCtx, ids: string[], sha: string, option: '--marquer' | '--articles' = '--marquer'): string | null {
  return deferredArgv(c, ['deliver', option, ids.join(','), '--sha', sha, '--jour', c.today]);
}

/**
 * L948 : le `raf start <lot>` de `cadence local start` (le lot passe à doing) suit la même règle que raf start : mis en attente quand une porte, ou un run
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
  if (!holder || !retainedBy(holder, [...commandsOf(readPending(c.root)), argv[0]!], c)) return null;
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
    // L982 : les sous-tâches closes par un run passent dans l'attente du programme qui tient le dépôt, plutôt que d'être perdues avec le refus.
    for (const w of first) io.out(deferPlanWrite(root, holder, w.argv, io.now()));
    throw new RafError(`attente appliquer refusé : la branche ${holder.branch} est encore tenue par ${holder.label} (pid ${holder.pid}) — il l'appliquera en rendant le dépôt`);
  }
  if (all.length === 0 && first.length === 0) {
    io.out('rien en attente');
    return 0;
  }
  return apply(c, run, first);
}

/** L982 : `--sous-taches L1/t1,L1/t2` (écrit par cadence run seul), les `raf done` des sous-tâches traitées par un run de correction intégré. */
function tasksClosed(c: EarlyCtx): PendingWrite[] {
  const v = c.values['sous-taches'];
  if (v === undefined) return [];
  const ids = String(v).split(',').map((s) => s.trim()).filter(Boolean);
  const bad = ids.find((id) => !/^[^/\s]+\/[^/\s]+$/.test(id));
  if (bad !== undefined || ids.length === 0) throw new RafError(`--sous-taches attend <lot>/<tâche>[,…] : ${bad ?? 'liste vide'}`);
  const date = c.io.now().toISOString();
  return ids.map((id) => ({ date, tenu: 'cadence run (sous-tâche traitée)', argv: ['done', id] }));
}
