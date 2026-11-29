// Le plan en attente (L695, D-9) : toute écriture de raf (L722, L779 pour start, L893 pour drop, todo, status…) sur une branche tenue par un programme, puis
// `raf attente [appliquer]` ; L893 : sous un cadence run dont le worktree ne touche pas ce qu'elle écrit, elle passe tout de suite.
import { carryRenumbered, checkRegistryWrite, deferNewDemande, isRegistryWrite } from './demande-commands.js';
import { checkGateUsage, reviewedAt, seenArgs } from './gates.js';
import { dirname } from 'node:path';
import { ARCHIVE_DIR } from '../archive.js';
import { applyPending, deferPlanWrite, type Holder, holderHere, PENDING_PLAN, type PendingWrite, readPending, retainingFiles, retains } from '../repo-held.js';
import { RafError } from '../plan.js';
import { buildCtx, type EarlyCtx, type Io, knownLot, planFileIn } from './context.js';

type Run = (argv: string[], io: Io) => number | Promise<number>;

// L722 : review et ux écrivaient le plan de l'arbre principal pendant qu'un run le tenait ; demande écrit le registre, commité avec le code.
// L779 (issue #66) : `raf start <lot> && cadence run … --fond` écrivait le plan de l'arbre principal pendant qu'un autre run le tenait.
// L893 (absorbe L825, L948) : drop écrivait le plan pendant un run alors que add était mis en attente ; toute commande qui écrit le plan suit la même règle.
const DEFERRABLE = new Set(['add', 'note', 'start', 'done', 'drop', 'todo', 'did', 'title', 'uses', 'move', 'public', 'screen', 'estimate', 'visible', 'ignore', 'docs-ok', 'review', 'ux', 'demande']);
/** Les commandes dont `rest[0]` est un lot : un lot inconnu est refusé avant la mise en attente. */
const ON_LOT = new Set(['note', 'drop', 'todo', 'did', 'title', 'uses', 'move', 'public', 'screen', 'estimate', 'visible', 'docs-ok', 'status']);
let applying = false;

/** L893 : la commande écrit-elle le plan ou le registre ? status, archive et plan ne l'écrivent qu'avec leurs arguments d'écriture. */
export function writesPlan(command: string, c: Pick<EarlyCtx, 'rest' | 'values'>): boolean {
  if (command === 'demande') return isRegistryWrite(c.rest);
  if (command === 'status') return c.rest.length > 0 || !!c.values.back;
  if (command === 'archive') return !c.values['dry-run'];
  if (command === 'plan') return !c.values.propose || !!c.values.apply;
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

/** Joue les écritures en attente avec `run` (des commandes synchrones : add, note, start, done, review, ux, demande) ; un start sans objet est retiré sans être joué. */
function apply(c: EarlyCtx, run: Run): number {
  applying = true;
  try {
    return applyPending(c.root, (argv, later) => {
      const stale = staleStart(argv, c);
      if (stale) {
        c.io.out(stale);
        return 0;
      }
      const code = run(argv, c.io);
      // Revue L841 r1 : un new renuméroté emmène les écritures en attente qui visaient son D-n réservé.
      for (const l of carryRenumbered(later)) c.io.out(l);
      return typeof code === 'number' ? code : 1;
    }, c.io.out);
  } finally {
    applying = false;
  }
}

/**
 * Avant la mise en attente (revue L722 r1) : une écriture invalide est refusée tout de suite, elle ne bloquerait plus à l'application les écritures
 * qui la suivent ; une revue fige ce qu'elle a relu (le dernier commit du lot et des dépôts voisins), rend les options qui le disent.
 */
function checked(command: string, c: EarlyCtx): string[] {
  if (command === 'demande') {
    checkRegistryWrite(c);
    return [];
  }
  if (command === 'start') {
    // Lot inconnu, déjà démarré ou clos, transition refusée par les états du plan : refusé en mémoire, rien n'est sauvé.
    const ctx = buildCtx({ ...c, command });
    ctx.need(1, 'start <id>');
    ctx.loadPlan().setStatus(c.rest[0]!, 'doing', c.today, { force: !!c.values.force });
    // Joué plus tard, un second start du même lot échouerait (« déjà doing ») et retiendrait toutes les écritures qui le suivent.
    if (readPending(c.root).some((w) => w.argv[0] === 'start' && w.argv[1] === c.rest[0])) throw new RafError(`${c.rest[0]} : raf start déjà en attente (raf attente le montre)`);
    return [];
  }
  if (ON_LOT.has(command) || (command === 'plan' && !c.values.propose)) {
    // L893 : un lot inconnu, ou un drop d'un lot déjà clos, joué plus tard échouerait et retiendrait toutes les écritures qui le suivent.
    if (!c.rest[0]) throw new RafError(`usage : raf ${command} <id> …`);
    const plan = buildCtx({ ...c, command }).loadPlan();
    knownLot(plan, c.rest[0], `sous-tâche inconnue : ${c.rest[0]}`);
    if (command === 'drop') plan.setStatus(c.rest[0], 'dropped', c.today, { force: !!c.values.force });
    return [];
  }
  if (command !== 'review' && command !== 'ux') return [];
  checkGateUsage(command, c.rest);
  if (c.rest[0] === 'enable') return [];
  const plan = buildCtx({ ...c, command }).loadPlan();
  const verdict = c.rest.slice(1).join(' ');
  // Le plan refuse en mémoire, rien n'est sauvé : sous-tâche, verdict vide, lot inconnu, plan en lecture seule.
  if (command === 'ux') {
    plan.recordUx(c.rest[0]!, verdict, c.today);
    return [];
  }
  const at = reviewedAt(plan, c.root, c.rest[0]!);
  plan.recordReview(c.rest[0]!, verdict, c.today, at.commit, at.repos);
  return seenArgs(at);
}

/** Les options que seule la mise en attente écrit : --vu et --vu-depot d'une revue (L722), --id et --jour d'un raf demande new (L841). */
function refuseInternalOptions(command: string, c: EarlyCtx): void {
  if (applying) return;
  if (c.values.vu !== undefined || c.values['vu-depot']) throw new RafError('--vu et --vu-depot sont réservés au plan en attente : la mise en attente d\'une revue les écrit, raf attente appliquer les lit');
  // Revue L841 r1 : --jour n'existe que pour raf demande new ; ailleurs, c'est une option inconnue (une faute de frappe ne passe pas en silence).
  if (command !== 'demande' && c.values.jour !== undefined) throw new RafError(`option inconnue : --jour (interne à raf demande new) — raf ${command} ne la lit pas`);
  if (command === 'demande' && (c.values.jour !== undefined || c.values.id !== undefined)) {
    throw new RafError('--id et --jour de raf demande new sont réservés au plan en attente : la mise en attente les écrit (le D-n réservé, le jour de la demande), raf attente appliquer les lit');
  }
}

/** Met l'écriture en attente (L841 : raf demande new y réserve son D-n) ; rend la ligne qui le dit. */
const deferred = (command: string, argv: string[], c: EarlyCtx, holder: NonNullable<ReturnType<typeof holderHere>>): string =>
  (command === 'demande' && c.rest[0] === 'new' ? deferNewDemande(c, holder) : deferPlanWrite(c.root, holder, [...argv, ...checked(command, c)], c.io.now()));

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
    c.io.out(deferred(command, argv, c, holder));
    return 0;
  }
  if (holder) {
    c.io.err(`raf: la branche ${holder.branch} est tenue par ${holder.label} (pid ${holder.pid}), mais son worktree ne touche pas ce que raf ${command} écrit : `
      + 'écrit tout de suite (L893), le run se rebase sur son commit');
  }
  if (pending.length > 0) apply(c, run);
  return null;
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
  const holder = holderHere(root);
  if (holder && retainedBy(holder, commandsOf(all), c)) throw new RafError(`attente appliquer refusé : la branche ${holder.branch} est encore tenue par ${holder.label} (pid ${holder.pid}) — il l'appliquera en rendant le dépôt`);
  if (all.length === 0) {
    io.out('rien en attente');
    return 0;
  }
  return apply(c, run);
}
