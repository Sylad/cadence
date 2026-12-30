// Les portes : raf ux / raf review, et les trois hooks git (pre-commit, post-commit, pre-push).
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readHookConfig } from '../hook/hook-config.js';
import { PorteRefusee, readPorteConfig } from '../porte/porte-config.js';
import { repoShas, resolveLotRepos } from '../repo/repos.js';
import { exemptPlanOnly, isPlanOnly, lotRunWork, lotWork, ownFiles } from '../plan/audit.js';
import { toDay, type Day } from '../dates.js';
import { PLAN_ACTIONS } from '../plan/plan-commit.js';
import { printUncommittedPlan } from '../plan/plan-uncommitted.js';
import { derivedRefusal } from '../plan/derived-guard.js';
import { isFixCommit, docsOkReason, staleDocCitations, touchesSource } from '../docsync/doc-follow.js';
import { matchesHead, readCommits, stage, stagedFiles, syncIndexWithHead } from '../git.js';
import { installHook, pendingCommitMessage, REFUSED } from '../hook/hook.js';
import { gateRefusal, pushedBranchShas, UNGATED_ENV, type PorteCI } from '../push/push-guard.js';
import { reviewRefusal, UNREVIEWED_ENV, type ReviewGuard } from '../push/push-review.js';
import type { PlanSideRefs } from '../plan/plan-side.js';
import { citedRefs } from '../plan/link.js';
import { loadEntries } from '../news/news.js';
import { Plan, RafError } from '../plan/plan.js';
import { dueLine, isDormant } from '../plan/recurring.js';
import { TITLE_MAX, truncate } from '../lead/lead.js';
import { commitRefusal, readPending } from '../repo/repo-held.js';
import { PASS_HELD_ENV, refRefusal } from '../repo/ref-guard.js';
import { type Ctx, type Io, parseCli, planFileIn, touchedLot } from './context.js';

const GATES = {
  ux: { on: 'revue UX obligatoire pour les lots visibles', already: 'revue UX déjà active', action: PLAN_ACTIONS.uxRecorded },
  review: { on: 'revue de code obligatoire pour les lots à commits', already: 'revue de code déjà active', action: PLAN_ACTIONS.reviewRecorded },
};

/** « raf ux … » et « raf review … » ont la même forme : activer la porte, ou noter le verdict d'un lot. */
/** Ce qu'une revue de code relit : le dernier commit compté du lot et celui de chaque dépôt voisin (null : aucun ; un plan en lecture seule ne lit pas git). */
interface ReviewedAt { commit: string | null; repos?: Record<string, string | null> }

export function reviewedAt(plan: Plan, root: string, lotId: string): ReviewedAt {
  // Les dépôts voisins du lot : un dépôt qu'on ne peut pas lire ferait enregistrer un verdict sur un sha non lu.
  const neighbours = plan.readonly || lotId.includes('/') ? undefined : resolveLotRepos(root, plan.lots().find((l) => l.id === lotId) ?? {});
  if (neighbours?.problems.length) throw new RafError(`${neighbours.problems.join(' ; ')} — la revue de code relit aussi les dépôts du lot`);
  // Tapée pendant le run du lot, avant son intégration, la revue relit la branche du run : son dernier commit du lot, pas celui de main.
  const commit = plan.readonly ? null : ((lotRunWork(plan, root, lotId)[0] ?? lotWork(plan, root, lotId)[0])?.sha ?? null);
  return { commit, ...(neighbours?.repos.length ? { repos: repoShas(plan, neighbours.repos, lotId) } : {}) };
}

/** Les refus d'usage de `raf ux|review`, joués aussi avant la mise en attente : une ligne sans lot ou sans verdict bloquerait celles qui la suivent. */
function checkGateUsage(kind: keyof typeof GATES, rest: string[]): void {
  if (rest.length < 1) throw new RafError(`usage : raf ${kind} enable | ${kind} <lot> "verdict"`);
  if (rest[0] !== 'enable' && rest.length < 2) throw new RafError(`usage : raf ${kind} <lot> "verdict"`);
}

/** L'instant où un verdict joué depuis le plan en attente a été tapé (posé par `raf attente appliquer` le temps de le jouer) ; null hors de là. */
let queuedAt: Date | null = null;
export function verdictQueuedAt(at: Date | null): void {
  queuedAt = at;
}

/** L'instant où la commande en cours a été tapée : celui de la mise en attente quand elle est jouée depuis le plan en attente, `now` sinon. */
export const typedAt = (now: Date): Date => (queuedAt && !Number.isNaN(queuedAt.getTime()) ? queuedAt : now);

/**
 * L1140 r2 : l'heure locale HH:MM écrite avec le verdict — cadence run y place la revue automatique restée en fichier parmi les revues du jour. Un
 * verdict joué depuis l'attente garde l'heure où il a été tapé, 00:00 s'il l'a été un jour d'avant (son jour au plan est celui de l'application) ;
 * rien quand le jour du verdict n'est pas celui de l'horloge (RAF_TODAY).
 */
function verdictTime(today: Day, now: Date): string | undefined {
  const at = typedAt(now), day = toDay(at);
  if (day > today) return undefined;
  return day < today ? (queuedAt ? '00:00' : undefined) : `${`${at.getHours()}`.padStart(2, '0')}:${`${at.getMinutes()}`.padStart(2, '0')}`;
}

/**
 * L1231 (troisième revue) : l'instant ISO (UTC) écrit avec l'heure — celui où le verdict a été tapé (mis en attente, il garde le sien, même d'un jour
 * d'avant). `time` seul se comparait à la fin d'un run dans le fuseau du lecteur : une revue de 19:10 à Paris passait, lue en UTC, pour postérieure à
 * un run fini à 18:54Z. Rien quand aucune heure n'est écrite (le jour du verdict n'est pas celui de l'horloge).
 */
function verdictInstant(today: Day, now: Date): string | undefined {
  if (verdictTime(today, now) === undefined) return undefined;
  return typedAt(now).toISOString();
}

/** `seen` : ce que la revue a relu quand elle a été tapée (revue mise en attente), sinon lu maintenant. */
function gate(
  kind: keyof typeof GATES, rest: string[], loadPlan: () => Plan, root: string, today: Day, io: Io,
  opts: { verbose: boolean; commit: string | undefined; seen?: ReviewedAt },
): number {
  checkGateUsage(kind, rest);
  const plan = loadPlan();
  if (rest[0] === 'enable') {
    const changed = kind === 'ux' ? plan.enableUx(today) : plan.enableReview(today);
    plan.save();
    io.out(changed ? `${GATES[kind].on} à partir du ${today}` : `${GATES[kind].already} depuis le ${kind === 'ux' ? plan.uxSince : plan.reviewSince}`);
    return 0;
  }
  // Le plan refuse lui-même une sous-tâche, un verdict vide, un lot inconnu.
  const verdict = rest.slice(1).join(' ');
  const now = io.now(); // lue une fois : l'heure et l'instant écrits sont le même moment
  plan.verdictTime = verdictTime(today, now);
  plan.verdictInstant = verdictInstant(today, now);
  if (kind === 'ux') plan.recordUx(rest[0], verdict, today);
  // Le verdict vaut jusqu'au dernier commit compté du lot ; un plan en lecture seule refuse sans lire git.
  else {
    const { commit, repos } = opts.seen ?? reviewedAt(plan, root, rest[0]);
    plan.recordReview(rest[0], verdict, today, commit, repos);
  }
  plan.save();
  touchedLot(plan, rest[0], opts.verbose, io);
  // Comme `raf done` : le plan et la copie publiée que `plan.onWrite` vient de régénérer partent dans le même commit.
  printUncommittedPlan(io.out, plan, root, rest[0], opts.commit, GATES[kind].action);
  return 0;
}

/** Un titre de lot n'est jamais rendu en entier par défaut : ~300 caractères répétés à chaque commande, chaque commit de plan. */
function shortTitle(title: string, verbose: boolean | undefined): string {
  return verbose ? title : truncate(title, TITLE_MAX);
}

/**
 * Pre-commit : un commit qui cite un lot encore todo. `warn` (défaut) : rien ici, le post-commit avertit ; `refuse` :
 * échoue (REFUSED) avec « raf start <id> » ; `start` : démarre le lot et met le plan dans l'index, donc dans CE commit,
 * mais seulement si le plan est identique à HEAD : sinon rien n'est démarré (message, puis avertissement du post-commit).
 * Ne rend REFUSED que pour un refus : toute autre panne laisse le commit passer. Sans message lisible (éditeur), rien.
 */
function preCommit(load: (() => Plan) | null, mode: 'warn' | 'refuse' | 'start' | undefined, root: string, today: Day, io: Io): number {
  if (!load || !mode || mode === 'warn') return 0;
  try {
    const message = pendingCommitMessage(io.env);
    if (message === null) return 0;
    const plan = load();
    const [subject = '', ...body] = message.split('\n');
    const refs = citedRefs({ sha: '', day: today, subject, body: body.join('\n').trim() }, plan.refs);
    const staged = stagedFiles(root);
    const own = ownFiles(plan, root);
    // Entretien du plan : tous les fichiers du commit sont ceux du plan (la configuration seule ne compte pas).
    if (staged.length > 0 && staged.every((f) => own.has(f) && f !== relative(root, plan.configFile ?? join(root, 'cadence.yaml')))) return 0;
    const todo = [...new Set(refs.map((r) => r.lot))].filter((id) => {
      const lot = plan.lots().find((l) => l.id === id);
      return lot?.status === 'todo' && !isDormant(lot, today);
    });
    if (todo.length === 0) return 0;
    if (mode === 'refuse') {
      for (const id of todo) io.err(`raf: ${id} est encore todo — commit refusé (hook.autostart: refuse)${plan.readonly ? '' : ` : raf start ${id}`} (--no-verify pour passer outre)`);
      return REFUSED;
    }
    if (plan.readonly) return 0;
    const file = relative(root, plan.path);
    // Un plan déjà modifié (stagé ou non) : le restager emporterait ces modifications dans ce commit, ou, sur un
    // commit partiel, les perdrait. On ne démarre rien ; le post-commit avertit comme en mode warn.
    if (!matchesHead(root, file)) {
      io.err(`raf: plan modifié non commité : démarrage automatique sauté (hook.autostart: start), raf start ${todo.join(' ')} à la main`);
      return 0;
    }
    for (const id of todo) plan.setStatus(id, 'doing', today, {});
    try {
      plan.save();
    } catch (e) {
      if (!(e instanceof RafError)) throw e;
      // plan.onWrite en échec : le plan est resté tel quel, le commit part sans lui et le dit.
      io.err(`raf: démarrage automatique refusé : ${e.message} ; raf start ${todo.join(' ')} à la main`);
      return 0;
    }
    for (const id of todo) io.err(`raf: ${id} était todo — raf start ${id} fait par le hook, plan inclus dans ce commit`);
    stage(root, file);
    for (const f of plan.produced) stage(root, f);
  } catch {
    // Un hook ne doit jamais gêner un commit, hors refus.
  }
  return 0;
}

/**
 * Pre-commit `hook.docs` : un `fix(` qui touche src/ et change un identifiant (déclaration, option) cité par une ligne de doc ou d'aide
 * que le commit ne touche pas est refusé (`refuse`, code 3) ou signalé (`warn`), sauf `docs-ok: <raison>` dans le message.
 * Comme le reste du hook : sans message lisible ou en cas de panne, le commit passe.
 */
function docsFollow(mode: 'warn' | 'refuse' | undefined, root: string, io: Io): number {
  if (!mode) return 0;
  try {
    const message = pendingCommitMessage(io.env);
    if (message === null || !isFixCommit(message) || !touchesSource(stagedFiles(root)) || docsOkReason(message)) return 0;
    const stale = staleDocCitations(root);
    if (stale.length === 0) return 0;
    for (const c of stale) io.err(`raf: ${c.file}:${c.line} cite ${c.id} que ce correctif change : ${c.text.slice(0, 100)}`);
    io.err(`raf: documentation qui ne suit pas le correctif${mode === 'refuse' ? ' — commit refusé (hook.docs: refuse)' : ''} : mettre ces lignes à jour dans ce commit, ou « docs-ok: <raison> » dans le message si elles restent vraies${mode === 'refuse' ? ' (--no-verify pour passer outre)' : ''}`);
    return mode === 'refuse' ? REFUSED : 0;
  } catch {
    return 0;
  }
}

function postCommit(load: (() => Plan) | null, newsDir: string, root: string, today: Day, io: Io, mode?: 'warn' | 'refuse' | 'start', verbose?: boolean): number {
  if (!load) return 0;
  try {
    const plan = load();
    if (mode === 'start' && !plan.readonly) syncIndexWithHead(root, relative(root, plan.path));
    const head = readCommits(root, { range: '-1' })[0];
    if (!head) return 0;
    const refs = citedRefs(head, plan.refs);
    if (refs.length === 0) {
      const planOnly = exemptPlanOnly({ byLot: new Map(), orphans: [head], unknown: [] }, plan, root).orphans.length === 0;
      if (!planOnly && !/^Merge\b/.test(head.subject)) {
        io.err('raf: commit sans lot — citer un identifiant la prochaine fois (raf now)');
      }
      return 0;
    }
    const lots = new Map(plan.lots().map((l) => [l.id, l]));
    const planning = isPlanOnly(head.sha, plan, root);
    for (const r of refs) {
      const lot = lots.get(r.lot);
      if (!lot) io.err(`raf: ${r.lot} n'existe pas dans le plan`);
      else if (isDormant(lot, today)) io.err(`raf: ${r.lot} est récurrent (${dueLine(lot, today)})${plan.readonly ? '' : ` — refait : raf done ${r.lot}`}`);
      else if (lot.status === 'todo' && !planning) io.err(`raf: ${r.lot} est encore todo${plan.readonly ? '' : ` — raf start ${r.lot}`}`);
      else io.err(`raf: ${r.lot} (${lot.status}) ${shortTitle(lot.title, verbose)}`);
    }
    const entries = loadEntries(newsDir);
    for (const id of new Set(refs.map((r) => r.lot))) {
      if (lots.get(id)?.visible && !entries.some((e) => e.lots.includes(id))) io.err(`raf: ${id} est visible : cadence news new ${id}`);
    }
  } catch {
    // Un hook ne doit jamais gêner un commit.
  }
  return 0;
}

/**
 * `raf hook pre-push` : quand le projet déclare une porte, refuse (code 3) un push dont le sha de tête n'a pas de verdict vert de `cadence verify --gate`
 * (`CADENCE_PUSH_UNGATED=1` passe outre, et le dit) ; un commit qui ne change que le plan reprend le verdict de son parent. Une porte refusée pour son
 * ancien nom `orchestrate:` (`PorteRefusee`) refuse le push d'une branche, verdict ou non, en nommant `cadence migrate` (même variable pour passer outre) ;
 * une autre config illisible laisse passer. `porte.push: ci` (L1354) : la branche principale part sans verdict quand sa CI joue chaque envoi.
 * Puis refuse un push qui emporte un commit de lot sans verdict de revue postérieur (`reviewRefusal`, `CADENCE_PUSH_UNREVIEWED=1` passe outre) ; une panne
 * de cette garde laisse passer le push, en le disant.
 */
/** Ce que lit le hook pre-push : le dépôt, le distant reçu en argument, la config, le
 * plan (relatif à la racine) et de quoi charger le plan pour la garde de revue. */
interface PrePushArgs {
  root: string;
  remoteName: string | undefined;
  configPath: string;
  planFile: string;
  review: Omit<ReviewGuard, 'plan' | 'verdictCommand'> & { load: (() => Plan) | null };
}

/** La porte que le projet déclare : aucune (faux), exigée (vrai), ou remplacée sur la branche principale par sa CI (`porte.push: ci`, L1354). */
function porteAuPush(config: ReturnType<typeof readPorteConfig> | null, remoteName: string | undefined): boolean | PorteCI {
  if (!config?.test && !config?.build) return false;
  return config.push === 'ci' ? { remote: remoteName || undefined } : true;
}

function prePush(io: Io, { root, remoteName, configPath, planFile, review }: PrePushArgs): number {
  let input = '';
  try {
    input = io.stdin ? io.stdin() : readFileSync(0, 'utf8');
  } catch {
    return 0;
  }
  // La porte du projet : une config illisible ne gêne pas un push ; l'ancienne clé orchestrate: refusée, si (jamais un push sans porte, en silence).
  let config: ReturnType<typeof readPorteConfig> | null = null;
  let refusee: string | null = null;
  try {
    config = readPorteConfig(configPath);
  } catch (e) {
    if (e instanceof PorteRefusee) refusee = e.message; // sinon, config illisible : ni porte ni clé de verdict
  }
  const side = gateSide(config, { planFile, config: relative(root, configPath) });
  const refusal = refusee
    ? (pushedBranchShas(input).length ? `push refusé — ${refusee} ; ${UNGATED_ENV}=1 git push … pour passer outre` : null)
    : gateRefusal(root, porteAuPush(config, remoteName), input, planFile, side);
  const gated = overridable(io, refusal, UNGATED_ENV);
  if (gated) return gated;
  if (!review.load) return 0;
  let unreviewed: string | null = null;
  try {
    unreviewed = reviewRefusal(
      { ...review, plan: withPendingReviews(review.load(), root, io), verdictCommand: config?.verdict }, input, remoteName || undefined);
  } catch (e) {
    io.err(`raf: revue de code au push non vérifiée : ${(e as Error).message}`);
  }
  return overridable(io, unreviewed, UNREVIEWED_ENV);
}

/**
 * Sans `gate.readsPlan`, aucun test ne lit le plan : un commit de plan seul (plan, `.cadence/`, sorties de `plan.onWrite` lues au commit)
 * reprend le verdict du sha dessous. Un test qui lit un autre fichier de `.cadence/` (`docs-ok.yaml`) le déclare aussi. Avec `readsPlan`, le plan et
 * le registre des demandes (`.cadence/demandes/*.json`) héritent encore, seuls ou ensemble (`planVerdict`).
 */
function gateSide(config: ReturnType<typeof readPorteConfig> | null, refs: PlanSideRefs): PlanSideRefs | undefined {
  return config?.gate?.readsPlan ? undefined : refs;
}

/** Un refus du hook pre-push que la variable `env` (posée à 1) passe outre en le disant : 0 si rien n'est refusé ou si la variable est posée, REFUSED sinon. */
function overridable(io: Io, refusal: string | null, env: string): number {
  if (!refusal) return 0;
  if (io.env[env] === '1') {
    io.err(`raf: ${refusal.replace(/^push refusé/, 'push passé outre')} — ${env}=1 est posée`);
    return 0;
  }
  io.err(`raf: ${refusal}`);
  return REFUSED;
}

/** Pre-commit : un commit sur une branche tenue par un programme est refusé, avec le geste à faire. Une panne laisse passer le commit. */
function heldBranch(io: Io): boolean {
  let refusal: string | null = null;
  try {
    refusal = commitRefusal(io.cwd, io.env);
  } catch {
    return false;
  }
  if (refusal) io.err(`raf: ${refusal}`);
  return refusal !== null;
}

/** Pre-commit : le plan ou une entrée des Nouveautés commité sans son fichier dérivé à jour est refusé (L939). Une panne laisse passer le commit. */
function staleDerived(load: (() => Plan) | null, root: string, newsDir: string, io: Io): number {
  let refusal: string | null = null;
  try {
    refusal = load ? derivedRefusal(root, load(), newsDir) : null;
  } catch {
    return 0;
  }
  if (!refusal) return 0;
  io.err(`raf: ${refusal}`);
  return REFUSED;
}

/**
 * Reference-transaction (L1062) : une commande git qui déplace une branche tenue (cherry-pick, merge, pull, rebase…) est refusée, avec le geste ;
 * `PASS_HELD_ENV=1` la laisse passer en le disant. Une panne laisse passer la transaction.
 */
function heldRefs(io: Io): number {
  let refusal: ReturnType<typeof refRefusal> = null;
  try {
    refusal = refRefusal(io.cwd, io.stdin ? io.stdin() : readFileSync(0, 'utf8'), io.env);
  } catch {
    return 0;
  }
  if (!refusal) return 0;
  if (io.env[PASS_HELD_ENV] === '1') {
    io.err(`raf: ${refusal.passed}`);
    return 0;
  }
  io.err(`raf: ${refusal.text}`);
  return REFUSED;
}

/** raf hook install|pre-commit|post-commit|pre-push|reference-transaction. */
export function cmdHook(c: Ctx): number | Promise<number> {
  const { rest, values, io, today, root, configPath, planPath, loadPlan, newsDir } = c;
  if (rest[0] === 'install') {
    const { path, changed, moved } = installHook(io.cwd);
    if (moved) io.out(`bloc raf déplacé en tête du script (il s'exécutait après un exit précoce du hook maison) : ${moved}`);
    io.out(changed ? `hook installé : ${path}` : `hook déjà présent : ${path}`);
    return 0;
  }
  if (rest[0] === 'post-commit') {
    return postCommit(existsSync(planPath) ? loadPlan : null, newsDir, root, today, io, readHookConfig(configPath).autostart, !!values.verbose);
  }
  if (rest[0] === 'pre-commit') {
    if (heldBranch(io)) return REFUSED;
    const config = readHookConfig(configPath);
    const load = existsSync(planPath) ? loadPlan : null;
    return docsFollow(config.docs, root, io) || staleDerived(load, root, newsDir, io) || preCommit(load, config.autostart, root, today, io);
  }
  if (rest[0] === 'pre-push') {
    const planFile = planFileIn(root, planPath);
    const loadAt = (path: string) => Plan.load(path, { ...c.planConfig?.settings, config: configPath });
    return prePush(io, { root, remoteName: rest[1], configPath, planFile, review: { root, planFile, loadAt, load: existsSync(planPath) ? loadPlan : null } });
  }
  return (OTHER_HOOKS[rest[0] ?? ''] ?? hookUsage)(io);
}

/**
 * La garde de revue de `cadence release` (L1099) : le plan relu du disque à chaque appel (jamais le cache de la commande : une revue notée entre la
 * préparation et la reprise compte), avec les revues mises en attente comme au hook pre-push (`withPendingReviews` : un `raf review` noté pendant
 * qu'un run tient le plan compte), la clé de verdict de `porte.verdict` ; null sans plan. `build` construit le contexte (cadence.yaml lu) :
 * une config ou un plan illisibles lèvent en nommant le fichier fautif, et la release refuse.
 */
export function releaseReviewGuard(build: () => Ctx): ReviewGuard | null {
  let c: Ctx;
  let verdictCommand: string | undefined;
  try {
    c = build();
    verdictCommand = existsSync(c.configPath) ? readPorteConfig(c.configPath).verdict : undefined;
  } catch (e) {
    throw new RafError(`la configuration (cadence.yaml) ne se lit pas : ${firstLine(e)} ; corriger cadence.yaml`);
  }
  if (!existsSync(c.planPath)) return null;
  const loadAt = (path: string) => Plan.load(path, { ...c.planConfig?.settings, config: c.configPath });
  let plan: Plan;
  try {
    plan = withPendingReviews(loadAt(c.planPath), c.root, c.io, 'à la release');
  } catch (e) {
    throw new RafError(`le plan ${relative(c.root, c.planPath)} ne se lit pas : ${firstLine(e)} ; corriger le plan`);
  }
  return { root: c.root, planFile: planFileIn(c.root, c.planPath), loadAt, plan, verdictCommand };
}

const firstLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0]!;

const hookUsage = (): never => {
  throw new RafError('usage : raf hook install|pre-commit|post-commit|pre-push|reference-transaction');
};
const OTHER_HOOKS: Record<string, (io: Io) => number> = { 'reference-transaction': heldRefs };

/** Les options internes d'une revue mise en attente : `--vu <sha|aucun>` et `--vu-depot <dépôt>=<sha|aucun>`, une par dépôt voisin. */
const NONE = 'aucun';
export function seenArgs(at: ReviewedAt): string[] {
  return ['--vu', at.commit ?? NONE, ...Object.entries(at.repos ?? {}).flatMap(([rel, sha]) => ['--vu-depot', `${rel}=${sha ?? NONE}`])];
}

function seenOf(vu: string, depots: string[] = []): ReviewedAt {
  const sha = (v: string) => (v === NONE ? null : v);
  const repos = Object.fromEntries(depots.map((d) => [d.slice(0, d.lastIndexOf('=')), sha(d.slice(d.lastIndexOf('=') + 1))]));
  return { commit: sha(vu), ...(depots.length ? { repos } : {}) };
}

/**
 * Un `raf review` mis en attente (porte en cours, ou run qui touche le plan) compte pour la garde du push : il est joué en mémoire
 * sur le plan lu, avec ce qu'il a relu (`--vu`), jamais sauvé. Une revue en attente illisible ou refusée par le plan ne compte pas, et une ligne le dit.
 * Une attente abîmée ferme la garde, jamais ne l'ouvre — un fichier illisible ou une écriture dont `argv` n'est pas une liste de mots n'ajoute
 * aucun verdict (une erreur qui sortirait de la garde l'ouvrirait : une panne de la garde laisse passer le push).
 */
function withPendingReviews(plan: Plan, root: string, io: Io, where = 'au push'): Plan {
  const pending = pendingWrites(root, io, where);
  for (const w of pending) {
    const argv = wordList((w ?? {}) as { argv?: unknown }, io, where);
    // La commande est la première positionnelle (une option tapée avant elle, `raf --verbose review …`, ne cache pas la revue).
    if (!argv?.includes('review')) continue;
    try {
      const review = pendingReview(argv, (w as { date?: unknown }).date);
      if (review) plan.recordReview(review.lot, review.verdict, review.day, review.seen.commit, review.seen.repos);
    } catch (e) {
      // Jamais en silence — le refus qui suit nommerait le lot « sans verdict » sans dire que sa revue en attente n'a pas pu compter.
      io.err(`raf: revue en attente non comptée ${where} : raf ${argv.join(' ')} — ${(e as Error).message}`);
    }
  }
  return plan;
}

/** Les écritures en attente ; un fichier illisible, ou qui n'est pas une liste, n'en donne aucune et le dit (la garde reste fermée). */
function pendingWrites(root: string, io: Io, where: string): unknown[] {
  try {
    const read: unknown = readPending(root);
    if (Array.isArray(read)) return read;
    throw new Error("ce n'est pas une liste d'écritures");
  } catch (e) {
    io.err(`raf: écritures en attente illisibles, aucune revue en attente comptée ${where} — ${(e as Error).message}`);
    return [];
  }
}

/** L'`argv` d'une écriture en attente s'il est une liste de mots ; sinon null, dit quand il ressemble à une revue (`argv: review …` en chaîne). */
function wordList(w: { argv?: unknown }, io: Io, where: string): string[] | null {
  if (Array.isArray(w.argv) && w.argv.every((a) => typeof a === 'string')) return w.argv as string[];
  if (JSON.stringify(w.argv ?? null).includes('review')) io.err(`raf: revue en attente non comptée ${where} : argv illisible (${JSON.stringify(w.argv)})`);
  return null;
}

/** La revue que porte une écriture en attente (null pour `review enable` ou une autre commande) ; lève quand elle ne peut pas compter. */
function pendingReview(argv: string[], date: unknown): { lot: string; verdict: string; day: Day; seen: ReviewedAt } | null {
  const { values, positionals } = parseCli(argv);
  const [command, lot, ...words] = positionals;
  if (command !== 'review' || lot === 'enable') return null;
  if (!lot || typeof values.vu !== 'string') throw new RafError('sans lot ou sans --vu');
  if (typeof date !== 'string') throw new RafError('sans date');
  return { lot, verdict: words.join(' '), day: date.slice(0, 10) as Day, seen: seenOf(values.vu, values['vu-depot']) };
}

/** raf ux|review : active la porte, ou note le verdict d'un lot. */
export function cmdGate(c: Ctx): number {
  const { command, rest, values, io, today, root, planConfig, loadPlan } = c;
  return gate(command as keyof typeof GATES, rest, loadPlan, root, today, io, {
    verbose: !!values.verbose, commit: planConfig?.commit, seen: values.vu === undefined ? undefined : seenOf(values.vu, values['vu-depot']),
  });
}
