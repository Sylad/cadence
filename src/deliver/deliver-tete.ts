import { deliveryLots, isPlanSideOnly } from '../plan/audit.js';
import { changedFiles, isAncestor, readCommits, tryGit, upstreamHead, upstreamIsDefaultBranch, type Commit } from '../git.js';
import type { Plan } from '../plan/plan.js';
import { previousDelivery } from './deliver-blocks.js';
import { planOnlySince } from './deliver-ci.js';
import type { DeliverConfig, DeliverCtx, DeliverDeps, GhRun } from './deliver.js';
import type { HeadAbove } from './deliver-verify.js';

/**
 * L1071 (maritime, 04-12) : `deliver --sha 299059c` refusé « AUCUN run CI » parce que GitHub ne construit que la tête d'un
 * push (17a565e), dont les commits au-dessus de 299059c ne touchaient que le plan. L1078 (warhammer, 05-12) : la même
 * situation attendait 5 min avant d'échouer. Quand le sha n'a aucun run, avant toute attente, on cherche un descendant
 * poussé qui en a et que seuls des commits du côté du plan séparent du sha (`isPlanSideOnly` : le fichier de plan lu dans
 * la configuration, `.cadence/**` dont le registre des demandes, les fichiers que le plan régénère) : la livraison s'arrête
 * (code 2) en le proposant avec la commande exacte, sans jamais le livrer d'elle-même. Une tête poussée qui en a mais qu'un
 * commit d'autre chose sépare du sha nomme ce commit dans le refus.
 */
type HeadChoice = { kind: 'sha' } | { kind: 'refuse'; message: string };
type Gh = (sha: string, branch?: string) => GhRun[];
interface Tip {
  sha: string;
  ref: string;
  branch: string;
  distance: number;
}
/** Un descendant poussé du sha, atteint par des commits de plan seuls (`commits`, du plus ancien au plus récent, lui compris). */
interface Candidate {
  sha: string;
  tip: Tip;
  commits: Commit[];
}

/** Descendants interrogés au plus : gh coûte jusqu'à trois appels d'API par sha. */
const MAX_CANDIDATES = 10;

const short = (sha: string) => sha.slice(0, 7);

/** Argument rendu tel quel au script par sh, quels que soient ses espaces, guillemets ou jokers. */
export function shellQuote(arg: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

export const guardMessage = (sha: string, lots: { id: string; state: string }[]) =>
  `${short(sha)} contient des commits de lots ni terminés ni prêts : ${lots.map((l) => `${l.id} (${l.state})`).join(', ')} ; livrer un sha antérieur, ou relire ces lots (raf review) avant`;

/**
 * Lots bloquants d'un `--sha` : il emporte les commits de TOUS les lots sous lui (« L49 seul » livre aussi L50 et L51, non relus) ; la simulation les
 * nomme, avec leur état ; ceux qu'un plan en lecture seule laisse passer sans revue sont dits.
 */
function shaLots(ctx: DeliverCtx, sha: string): { id: string; state: string }[] {
  if (ctx.sha === undefined || !ctx.plan) return [];
  const last = previousDelivery(ctx), from = last && isAncestor(ctx.root, last, sha) ? last : null;
  const lots = deliveryLots(ctx.plan, ctx.root, sha, from);
  const listed = lots.length ? lots.map((l) => `  ${l.id} « ${l.title} » — ${l.state}`) : ['  (aucun)'];
  if (ctx.dryRun) for (const line of [`Lots de l'intervalle ${from ? `${from.slice(0, 7)}..` : 'jusqu\'à '}${sha.slice(0, 7)} :`, ...listed]) ctx.out(line);
  const blocking = lots.filter((l) => l.blocking), unchecked = lots.filter((l) => l.unchecked).map((l) => l.id).join(', ');
  if (unchecked && !blocking.length && !ctx.dryRun) ctx.out(`Plan en lecture seule, sans champ de revue : ${unchecked} livré(s) avec leurs commits sous ${sha.slice(0, 7)}, relecture non vérifiée par cadence`);
  return blocking;
}

/** La livraison EST le push : l'hôte (Cloudflare Pages) construit chaque tête poussée, cadence ne déploie rien (`ci: none`, ni `deploy` ni `script`). */
export const builtAtPush = (config: DeliverConfig): boolean => config.script === undefined && config.deploy.length === 0 && config.ci === 'none';

/** La tête poussée de la branche de production suivie, telle que connue localement (aucun réseau) ; null sur une branche de travail. */
export function productionHead(root: string): { ref: string; sha: string } | null {
  const up = upstreamHead(root);
  return up && upstreamIsDefaultBranch(root, up.ref) ? up : null;
}

/**
 * L1201 (claude-code-codex L141, 17-12) : sur un hôte qui construit la tête poussée, le site ne sert jamais le sha d'un lot sous un commit
 * de plan. Rend de quoi lire la tête dont la version vaut celle de `sha` : elle en descend, et CHAQUE commit entre les deux ne touche que le
 * plan (`isPlanSideOnly`) ; sinon la même tête, refusée, avec le commit qui la refuse ; null sans tête au-dessus du sha, ou sans plan. À relire à chaque essai, un push change la tête ; les commits d'une tête déjà vue ne sont pas relus.
 * `plan` n'est appelé que devant une tête au-dessus du sha.
 */
export function pushedHeadReader(root: string, config: DeliverConfig, plan: () => Plan | null, sha: string): () => HeadAbove {
  if (!builtAtPush(config)) return () => null;
  let seen: { sha: string; head: HeadAbove } | null = null;
  const judge = (up: { ref: string; sha: string }): HeadAbove => {
    if (up.sha === sha || !isAncestor(root, sha, up.sha)) return null;
    const loaded = plan();
    if (!loaded) return null;
    const commits = readCommits(root, { range: `${sha}..${up.sha}` }).reverse(); // du plus ancien au plus récent
    const other = commits.find((c) => !isPlanSideOnly(c.sha, loaded, root));
    if (other) return { ...up, other: { sha: other.sha, subject: other.subject } };
    return commits.length > 0 ? { ...up, above: commits.length } : null;
  };
  return () => {
    const up = productionHead(root);
    if (!up) return null;
    if (seen?.sha !== up.sha) seen = { sha: up.sha, head: judge(up) };
    return seen.head;
  };
}

/** Têtes des branches distantes qui contiennent le sha (sans `origin/HEAD`), la plus proche d'abord. */
function remoteTips(root: string, sha: string): Tip[] {
  const out = tryGit(root, ['for-each-ref', '--contains', sha, '--format=%(objectname) %(refname:short) %(refname)', 'refs/remotes']) ?? '';
  const tips = new Map<string, Tip>();
  for (const [tip, ref, full] of out.split('\n').map((l) => l.trim().split(' '))) {
    if (!tip || !ref || !full || full.endsWith('/HEAD') || tips.has(tip)) continue;
    const distance = Number((tryGit(root, ['rev-list', '--count', `${sha}..${tip}`]) ?? '').trim()) || Infinity;
    tips.set(tip, { sha: tip, ref, branch: full.replace(/^refs\/remotes\/[^/]+\//, ''), distance });
  }
  return [...tips.values()].sort((a, b) => a.distance - b.distance);
}

function runsOf(gh: Gh, sha: string, branch?: string): GhRun[] | null {
  try {
    return gh(sha, branch);
  } catch {
    return null; // erreur de gh : on ne décide rien ici, l'attente de la CI (ou le script) la retrouvera
  }
}

/** `cadence deliver` tel que lancé, sur un autre sha : `--dry-run`, `--block` et les arguments du script sont gardés. */
export function deliverCommand(ctx: Pick<DeliverCtx, 'dryRun' | 'block' | 'args'>, sha: string): string {
  const parts = ['cadence deliver', ...(ctx.dryRun ? ['--dry-run'] : []), '--sha', sha, ...(ctx.block === undefined ? [] : ['--block', shellQuote(ctx.block)])];
  if (ctx.args.length) parts.push('--', ...ctx.args.map(shellQuote));
  return parts.join(' ');
}

const proposal = (ctx: DeliverCtx, sha: string, c: Candidate) =>
  `${short(sha)} n'a aucun run CI ; son descendant poussé ${short(c.sha)} (${c.tip.ref}) en a, et les ${c.commits.length} commit(s) ` +
  `au-dessus ne touchent que le plan (${c.commits.map((x) => short(x.sha)).join(', ')}) : rien n'est livré, pour livrer ce descendant : ${deliverCommand(ctx, c.sha)}`;

function refusal(root: string, sha: string, tip: Tip, other: Commit): string {
  const files = changedFiles(root, other.sha);
  const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? `, … (${files.length} fichiers)` : '');
  return (
    `aucun run CI pour ${short(sha)} ; la tête poussée ${short(tip.sha)} (${tip.ref}) qui le contient en a, mais le commit ${short(other.sha)} ` +
    `« ${other.subject} » entre les deux touche autre chose que le plan (${shown}) : livrer ${short(tip.sha)}, ou pousser ${short(sha)} seul ` +
    `(git push origin ${short(sha)}:<branche>) pour que la CI le construise`
  );
}

/**
 * Ce que devient une livraison du sha demandé quand il n'a aucun run CI. `sha` (rien ne change) dès que le doute existe :
 * le sha est lui-même une tête poussée (la CI le construit), il a des runs, gh est en erreur, ou aucun descendant poussé
 * n'a de run (la CI n'est peut-être pas encore apparue : l'attente habituelle tranchera).
 * gh n'est interrogé qu'au besoin, le plus proche d'abord : d'abord les descendants que seul le plan sépare du sha (le
 * premier qui a ses runs est proposé), puis, faute de mieux, les têtes séparées par autre chose (la première qui a ses
 * runs nomme le refus).
 */
function pushedHeadFor(ctx: DeliverCtx, gh: Gh, sha: string): HeadChoice {
  const { root, plan } = ctx;
  const tips = remoteTips(root, sha);
  if (tips.length === 0 || tips.some((t) => t.sha === sha)) return { kind: 'sha' };
  const own = runsOf(gh, sha);
  if (own === null || own.length > 0) return { kind: 'sha' };
  const sided = new Map<string, boolean>();
  const planSide = (c: Commit) => sided.get(c.sha) ?? sided.set(c.sha, isPlanSideOnly(c.sha, plan!, root)).get(c.sha)!;
  const read = tips.map((tip) => {
    const commits = readCommits(root, { range: ['--ancestry-path', `${sha}..${tip.sha}`] }).reverse(); // du plus ancien au plus récent
    const cut = commits.findIndex((c) => !planSide(c));
    return { tip, other: cut < 0 ? undefined : commits[cut], prefix: cut < 0 ? commits : commits.slice(0, cut) };
  });
  const candidates = new Map<string, Candidate>();
  for (const r of read) {
    r.prefix.forEach((c, i) => candidates.has(c.sha) || candidates.set(c.sha, { sha: c.sha, tip: r.tip, commits: r.prefix.slice(0, i + 1) }));
  }
  const nearest = [...candidates.values()].sort((a, b) => a.commits.length - b.commits.length).slice(0, MAX_CANDIDATES);
  const found = nearest.find((c) => (runsOf(gh, c.sha, c.tip.branch) ?? []).length > 0);
  if (found) return { kind: 'refuse', message: proposal(ctx, sha, found) };
  const blocked = read.find((r) => r.other && (runsOf(gh, r.tip.sha, r.tip.branch) ?? []).length > 0);
  return blocked ? { kind: 'refuse', message: refusal(root, sha, blocked.tip, blocked.other!) } : { kind: 'sha' };
}

/**
 * La bascule ne se tente que là où des runs GitHub décident : `ci: github` quand la CI est attendue, ou un script avec gh
 * authentifié. `--dry-run` la tente aussi (lecture seule : gh et git) : la simulation annonce la décision de la vraie livraison.
 */
function wantsHead(ctx: DeliverCtx, deps: Pick<DeliverDeps, 'ghReady'>, sha: string, script: boolean): boolean {
  if (!ctx.plan) return false;
  if (script) return deps.ghReady() === null;
  return ctx.config.ci === 'github' && !planOnlySince(ctx, sha);
}

/**
 * Les lots bloquants du sha livré, ou le refus qui l'arrête avant d'agir : un descendant poussé à proposer (L1078), une tête
 * poussée séparée du sha par un commit hors plan (L1071), ou des lots ni terminés ni prêts sous le sha.
 */
export function deliveredTarget(
  ctx: DeliverCtx,
  deps: Pick<DeliverDeps, 'gh' | 'ghReady'>,
  sha: string,
  script: boolean,
): { undelivered: { id: string; state: string }[]; refusal?: string } {
  const choice: HeadChoice = wantsHead(ctx, deps, sha, script) ? pushedHeadFor(ctx, deps.gh, sha) : { kind: 'sha' };
  if (choice.kind === 'refuse') return { undelivered: [], refusal: choice.message };
  const undelivered = shaLots(ctx, sha);
  return { undelivered, ...(undelivered.length && !ctx.dryRun ? { refusal: guardMessage(sha, undelivered) } : {}) };
}
