import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { headSha, repoStatus } from '../git.js';
import type { Day } from '../dates.js';
import { lastDelivery, readFailedEntries, recordVerifiedDelivery, sharedStateDir } from '../session/state.js';
import { previousDelivery } from '../deliver/deliver-blocks.js';
import { builtAtPush, productionHead } from '../deliver/deliver-tete.js';
import { onTermination } from '../proc.js';
import { announceDelivered, realDeps, type CheckDeps, type DeliveredCtx, type DeliverConfig, type VerifyCheck } from '../deliver/deliver.js';
import { describeCheck, type HeadAbove, relayOutput, retryCheck, retryOpts, seenAtHead, TIMED_OUT, type RetryOpts, waitFor } from '../deliver/deliver-verify.js';

function killGroup(pgid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(-pgid, sig);
  } catch {
    // groupe déjà vide
  }
}

/**
 * Une commande de vérification, en groupe de processus détaché (nouvelle session, sans tty) : au délai,
 * TOUT le groupe est tué (aucun enfant orphelin) ; un signal reçu par cadence lui est relayé. Asynchrone :
 * les vérifications tournent en parallèle. Réservé aux vérifications (verify, session start) — jamais
 * aux commandes de deliver, qui gardent le groupe de premier plan et le tty.
 * `opts.quiet` : sortie des commandes non relayée ; `opts.spawnFn` : le lanceur, remplaçable par le test qui vérifie l'ordre d'inscription du relais.
 */
export function execGroup(
  root: string, cmd: string, env: Record<string, string>, timeoutMs: number,
  opts: { quiet: boolean; spawnFn?: typeof spawn; onOutput?: (text: string) => void },
): Promise<number> {
  const { quiet, spawnFn = spawn, onOutput } = opts;
  return new Promise((resolve) => {
    // Le relais (Ctrl-C, SIGTERM ou raccrochage reçu par cadence, relayé au groupe avant de sortir) est inscrit AVANT le
    // lancement. Inscrit après, un signal arrivé entre le fork et l'inscription — le fils tourne déjà, cadence attend encore son
    // tour de processeur — tue cadence par le signal, sans relais : la vérification survit, orpheline (16 fois sur 200 sous
    // 64 boucles actives, jamais à vide). Le gestionnaire ne court qu'après ce bloc synchrone : le groupe est alors connu.
    let pgid: number | undefined;
    const forget = onTermination((sig) => {
      if (pgid !== undefined) killGroup(pgid, sig);
    });
    const child = spawnFn('sh', ['-c', cmd], {
      cwd: root,
      env: { ...process.env, ...env },
      // Une vérification à motif d'échec (failsOn) lit sa sortie : elle passe par cadence, recopiée à l'identique sauf en silence.
      stdio: onOutput ? ['ignore', 'pipe', 'pipe'] : quiet ? 'ignore' : ['ignore', 'inherit', 'inherit'],
      detached: true,
    });
    if (onOutput) {
      relayOutput(child.stdout, quiet ? null : process.stdout, onOutput);
      relayOutput(child.stderr, quiet ? null : process.stderr, onOutput);
    }
    const pid = child.pid;
    if (pid === undefined) {
      forget();
      child.once('error', () => resolve(127));
      return;
    }
    pgid = pid;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(pid, 'SIGKILL');
    }, timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      forget();
      if (timedOut) killGroup(pid, 'SIGKILL'); // sh mort avant ses enfants : le groupe est vidé quand même
      resolve(timedOut ? TIMED_OUT : signal ? 128 + (constants.signals[signal] ?? 0) : (code ?? 1));
    });
  });
}

/** Dépendances réelles des vérifications. `quiet` : sortie des commandes non relayée (rapport de session start). */
export function realCheckDeps(root: string, opts: { quiet?: boolean } = {}): CheckDeps {
  const { fetch, sleep, now } = realDeps(root);
  return { fetch, sleep, now, exec: (cmd, env, timeoutMs, onOutput) => execGroup(root, cmd, env, timeoutMs, { quiet: !!opts.quiet, onOutput }) };
}

interface VerifyResult {
  label: string;
  /** Cause de l'échec ; null quand l'effet est celui attendu. */
  reason: string | null;
}

/**
 * Rejoue des vérifications d'effet, TOUTES EN PARALLÈLE : chaque essai reçoit le budget entier
 * (`attemptMs`, tuée au-delà : « délai dépassé »), une vérification lente ne prend rien aux autres.
 * UNE passe par défaut ; avec `retryMs`, chacune est réessayée de son côté (toutes les POLL_VERIFY)
 * jusqu'à ce délai. `pushed` : la tête poussée dont la version est acceptée aussi (L1201). Durée totale bornée par retryMs + attemptMs, le double quand la tête est cherchée en vain. Résultats dans l'ordre des vérifications.
 * Le code d'une vérification est celui de deliver (tryCheck/retryCheck) : aucune règle n'est dupliquée.
 */
export async function replayChecks(
  checks: VerifyCheck[],
  deps: CheckDeps,
  sha: string,
  env: Record<string, string>,
  opts: { retryMs: number; attemptMs: number; retry?: RetryOpts; pushed?: () => HeadAbove },
): Promise<VerifyResult[]> {
  return Promise.all(
    checks.map(async (c) => {
      const { reason, head } = await retryCheck(c, deps, { sha, env, wait: waitFor(deps, opts.retryMs), attemptMs: () => opts.attemptMs, pushed: opts.pushed }, opts.retry);
      return { label: head ? `${describeCheck(c, head.sha)} (${seenAtHead(head, sha)})` : describeCheck(c, sha), reason };
    }),
  );
}

export const resultLine = (r: VerifyResult) => (r.reason === null ? `✓ ${r.label}` : `✗ ${r.label} — ${r.reason}`);

export function summaryLine(results: VerifyResult[]): string {
  const red = results.filter((r) => r.reason !== null).length;
  const n = results.length;
  return red === 0
    ? `verify : ${n}/${n} vérifications vertes`
    : `verify : ${red} effet${red > 1 ? 's' : ''} rouge${red > 1 ? 's' : ''} sur ${n} vérification${n > 1 ? 's' : ''}`;
}

/** Variables passées aux commandes de vérification, comme à celles de deliver. */
function verifyEnv(sha: string): Record<string, string> {
  return { CADENCE_SHA: sha, CADENCE_SHORT: sha.slice(0, 7), CADENCE_BRANCH: '' };
}

/**
 * Sha attendu par les vérifications (${SHA} / ${SHORT}) et note éventuelle pour le compte rendu.
 * - Par défaut : la dernière livraison, à défaut la tête (inchangé).
 * - `ci: none` SANS commande ni script de livraison : la livraison EST le push (Cloudflare Pages construit chaque
 *   push, plan compris), donc la tête de la branche amont suivie (état local de la référence, aucun réseau) —
 *   mais seulement si cet amont est la branche de production du dépôt distant : une branche de travail poussée
 *   avec -u n'est pas publiée, elle garde la règle par défaut. Des commits locaux non poussés ne changent pas
 *   ce sha mais sont dits dans la note.
 * - Sans amont : règle par défaut.
 */
export function expectedTarget(root: string, config: DeliverConfig, last: string | null): { sha: string; note: string | null } {
  const fallback = last ?? headSha(root) ?? '';
  if (!builtAtPush(config)) return { sha: fallback, note: null };
  const up = productionHead(root);
  if (!up) return { sha: fallback, note: null };
  const ahead = repoStatus(root).ahead;
  return { sha: up.sha, note: ahead > 0 ? `${ahead} commit(s) non poussé(s) — l'effet vérifié est celui de ${up.ref}` : null };
}

/** Sha attendu de la reprise et de `cadence verify` sans --sha. */
export const defaultTarget = (root: string, config: DeliverConfig) => expectedTarget(root, config, lastDelivery(sharedStateDir(root)));

interface VerifyCtx {
  config: DeliverConfig;
  /** Sha qui remplace ${SHA} / ${SHORT} (voir expectedTarget). */
  sha: string;
  /** Ligne d'information (commits non poussés), affichée avant les résultats. */
  note?: string | null;
  /** La tête poussée au-dessus de `sha`, acceptée ou refusée (pushedHeadReader) ; absente : `sha` seul. */
  pushed?: () => HeadAbove;
  /** Secondes de réessai ; 0 = une seule passe. */
  retry: number;
  out: (line: string) => void;
  /**
   * Journal des livraisons où un verify vert au sha de la dernière livraison rouge s'inscrit ; absent : rien n'est écrit.
   * `effects` : la ligne écrite est une livraison verte, elle annonce les lots livrés depuis la précédente et ouvre l'article à rafraîchir.
   * Construits seulement quand une ligne est écrite : un plan illisible n'empêche pas de rejouer les vérifications.
   */
  journal?: { dir: string; day: Day; effects: () => DeliveredCtx };
}

/** Délai de chaque essai d'une vérification de `cadence verify`. */
const VERIFY_ATTEMPT_MS = 120_000;

/** `cadence verify` : 0 tout vert, 1 un effet rouge, 2 rien à vérifier. */
export async function verifyCommand(ctx: VerifyCtx, deps: CheckDeps): Promise<number> {
  const { config, out } = ctx;
  if (config.verify.length === 0) {
    out(
      config.script !== undefined
        ? 'verify : aucune vérification déclarée — ce projet livre par son script (deliver.script) et ses contrôles sont les siens ; ' +
            'déclarer deliver.verify dans cadence.yaml pour les rejouer hors livraison'
        : 'verify : aucune vérification déclarée (deliver.verify)',
    );
    return 2;
  }
  if (ctx.note) out(ctx.note);
  const replay = { retryMs: ctx.retry * 1000, attemptMs: VERIFY_ATTEMPT_MS, retry: retryOpts(config), pushed: ctx.pushed };
  const results = await replayChecks(config.verify, deps, ctx.sha, verifyEnv(ctx.sha), replay);
  for (const r of results) out(resultLine(r));
  out(summaryLine(results));
  if (results.some((r) => r.reason !== null)) return 1;
  if (ctx.journal) {
    const block = readFailedEntries(ctx.journal.dir).at(-1)?.block; // le bloc de la livraison rouge : verify vert ne livre que lui
    const prev = previousDelivery({ state: ctx.journal.dir, block, config }); // lu avant l'écriture : la livraison précédente, d'où partent les lots annoncés
    if (recordVerifiedDelivery(ctx.journal.dir, ctx.journal.day, ctx.sha)) {
      out(`verify : ${ctx.sha.slice(0, 7)} avait une livraison rouge, l'effet est vert — inscrit au journal des livraisons`);
      let effects: DeliveredCtx;
      try {
        effects = ctx.journal.effects();
      } catch (e) {
        out(`verify : lots livrés non annoncés — ${(e as Error).message.split('\n')[0]}`);
        return 0;
      }
      announceDelivered({ ...effects, block, config: { blocks: config.blocks } }, prev, ctx.sha);
    }
  }
  return 0;
}

/**
 * Délai de chaque vérification de « session start », lancées en parallèle : c'est aussi, à la mise à mort
 * près, la durée totale — la reprise ne doit pas attendre un réseau absent.
 */
export const MORNING_BUDGET_MS = 10_000;

/**
 * Lignes « Effets en production » du rapport de reprise : un seul essai par vérification, borné. Rien à dire
 * (liste vide) pour un projet sans verify ; ne lève jamais — c'est un fait de plus, pas une condition.
 */
export async function effectLines(config: DeliverConfig, sha: string, deps: CheckDeps, note: string | null = null): Promise<string[]> {
  if (config.verify.length === 0) return [];
  const head = note ? [note] : [];
  try {
    const results = await replayChecks(config.verify, deps, sha, verifyEnv(sha), { retryMs: 0, attemptMs: MORNING_BUDGET_MS });
    const shown = results.filter((r) => r.reason !== null);
    return shown.length === 0 ? [...head, `✓ ${summaryLine(results)}`] : [...head, ...shown.map(resultLine), summaryLine(results)];
  } catch (e) {
    return [...head, `✗ verify : ${(e as Error).message}`];
  }
}
