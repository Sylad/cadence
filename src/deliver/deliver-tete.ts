import { deliveryLots, isPlanSideOnly } from '../plan/audit.js';
import { changedFiles, isAncestor, readCommits, tryGit, type Commit } from '../git.js';
import type { Plan } from '../plan/plan.js';
import { previousDelivery } from './deliver-blocks.js';
import { planOnlySince, stamped } from './deliver-ci.js';
import type { DeliverCtx, DeliverDeps, GhRun } from './deliver.js';

/**
 * L1071 (maritime, 04-12) : `deliver --sha 299059c` refusé « AUCUN run CI » parce que GitHub ne construit que la tête d'un
 * push (17a565e), dont les commits au-dessus de 299059c ne touchaient que le plan. Quand le sha n'a aucun run et qu'une
 * tête poussée qui le contient en a, la livraison prend cette tête si chaque commit entre les deux est du côté du plan
 * (`isPlanSideOnly` : le plan, `.cadence/**` dont le registre des demandes, les fichiers que le plan régénère) ; un seul
 * commit d'autre chose et elle refuse en le nommant.
 */
type HeadChoice = { kind: 'sha' } | { kind: 'head'; head: string; line: string } | { kind: 'refuse'; message: string };
type Gh = (sha: string, branch?: string) => GhRun[];
interface Tip {
  sha: string;
  ref: string;
  branch: string;
  distance: number;
}

const short = (sha: string) => sha.slice(0, 7);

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

const headLine = (sha: string, tip: Tip, commits: Commit[]) =>
  `${short(sha)} demandé n'a aucun run CI : livraison de ${short(tip.sha)} à sa place, tête poussée ${tip.ref} qui le contient et a ses runs ` +
  `(${commits.length} commit(s) au-dessus, tous du plan : ${commits.map((c) => short(c.sha)).join(', ')})`;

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
 * Le sha à livrer quand celui demandé n'a aucun run CI. `sha` (rien ne change) dès que le doute existe : le sha est
 * lui-même une tête poussée (la CI le construit), il a des runs, gh est en erreur, ou aucune tête qui le contient n'a de
 * run (la CI de la tête n'est peut-être pas encore apparue : l'attente habituelle tranchera).
 * gh n'est interrogé qu'au besoin, la tête la plus proche d'abord : d'abord les têtes que seul le plan sépare du sha (la
 * première qui a ses runs est livrée), puis, faute de mieux, les autres (la première qui a ses runs nomme le refus).
 */
function pushedHeadFor(root: string, plan: Plan, gh: Gh, sha: string): HeadChoice {
  const tips = remoteTips(root, sha);
  if (tips.length === 0 || tips.some((t) => t.sha === sha)) return { kind: 'sha' };
  const own = runsOf(gh, sha);
  if (own === null || own.length > 0) return { kind: 'sha' };
  const hasRuns = (tip: Tip) => (runsOf(gh, tip.sha, tip.branch) ?? []).length > 0;
  const read = tips.map((tip) => {
    const commits = readCommits(root, { range: `${sha}..${tip.sha}` }).reverse(); // du plus ancien au plus récent
    return { tip, commits, other: commits.find((c) => !isPlanSideOnly(c.sha, plan, root)) };
  });
  const planOnly = read.find((r) => r.commits.length > 0 && !r.other && hasRuns(r.tip));
  if (planOnly) return { kind: 'head', head: planOnly.tip.sha, line: headLine(sha, planOnly.tip, planOnly.commits) };
  const blocked = read.find((r) => r.other && hasRuns(r.tip));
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
 * Le sha livré et ses lots bloquants : le sha demandé, ou la tête poussée qui le contient (L1071, dit en une ligne).
 * `refusal` : la bascule refusée (un commit hors plan entre les deux), ou des lots ni terminés ni prêts sous le sha livré.
 */
export function deliveredTarget(
  ctx: DeliverCtx,
  deps: Pick<DeliverDeps, 'gh' | 'ghReady' | 'now'>,
  asked: string,
  script: boolean,
): { sha: string; undelivered: { id: string; state: string }[]; refusal?: string } {
  const choice: HeadChoice = wantsHead(ctx, deps, asked, script) ? pushedHeadFor(ctx.root, ctx.plan!, deps.gh, asked) : { kind: 'sha' };
  if (choice.kind === 'refuse') return { sha: asked, undelivered: [], refusal: choice.message };
  if (choice.kind === 'head') ctx.out(stamped(deps, choice.line));
  const sha = choice.kind === 'head' ? choice.head : asked;
  const undelivered = shaLots(ctx, sha);
  return { sha, undelivered, ...(undelivered.length && !ctx.dryRun ? { refusal: guardMessage(sha, undelivered) } : {}) };
}
