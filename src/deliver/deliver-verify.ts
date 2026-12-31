import type { CheckDeps, DeliverConfig, VerifyCheck } from './deliver.js';

/**
 * Les vérifications d'effet (deliver.verify) : lecture, essai, réessai borné. Partagé par deliver, `cadence verify` et
 * « session start ». L1072 : intervalle et nombre d'essais configurables, motif d'échec déclaré (`failsOn`).
 */

/** Code rendu par une commande tuée à son délai. */
export const TIMED_OUT = 124;
/** Intervalle de réessai par défaut d'une vérification : celui de deliver ET de `cadence verify --retry` (`deliver.verifyInterval`). */
const POLL_VERIFY = 10_000;
/** Sortie gardée d'une vérification à motif d'échec : le motif est cherché dans toute la sortie, jusqu'à cette borne. */
const FAILS_ON_KEPT = 1_048_576;
/** Longueur de la ligne citée dans la cause d'un motif d'échec trouvé. */
const LINE_SHOWN = 200;
// Séquences ANSI (couleurs) : écrites sans caractère de contrôle littéral dans le motif.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

export const codeText = (code: number) => (code === TIMED_OUT ? 'délai dépassé' : `code ${code}`);

function substitute(text: string, sha: string): string {
  return text.replaceAll('${SHA}', sha).replaceAll('${SHORT}', sha.slice(0, 7));
}

export function describeCheck(c: VerifyCheck, sha: string): string {
  if (c.command !== undefined) return c.command;
  const contains = c.contains === undefined ? '' : `, contient « ${substitute(c.contains, sha)} »`;
  return `GET ${substitute(c.url ?? '', sha)} → ${c.status ?? 200}${contains}`;
}

/** La tête poussée que l'hôte construit, séparée du sha demandé par `above` commits de plan seul (L1201, `pushedHeadReader`). */
export interface PushedHead {
  sha: string;
  /** « origin/main ». */
  ref: string;
  above: number;
}

/** « tête poussée 7080faa (origin/main) ». */
const headText = (h: PushedHead) => `tête poussée ${h.sha.slice(0, 7)} (${h.ref})`;

/** Annonce faite avant les vérifications : la version de la tête sera acceptée aussi. */
export const acceptedText = (h: PushedHead, sha: string) =>
  `${headText(h)}, ${h.above} commit${h.above > 1 ? 's' : ''} de plan seul au-dessus de ${sha.slice(0, 7)} : sa version est acceptée aussi`;

/** Où une vérification a passé quand ce n'est pas au sha demandé. */
export const seenAtHead = (h: PushedHead, sha: string) => `${headText(h)}, plan seul au-dessus de ${sha.slice(0, 7)}`;

/** « — vérification 1/2 passée à la tête poussée … » à la fin de la ligne verte ; `passed` : la tête (null : le sha) de chaque vérification. */
export function atHeadNote(passed: (PushedHead | null)[], sha: string): string {
  const notes = passed.flatMap((h, i) => (h ? [`vérification ${i + 1}/${passed.length} passée à la ${seenAtHead(h, sha)}`] : []));
  return notes.length ? ` — ${notes.join(' ; ')}` : '';
}

/** La vérification dépend-elle du sha ? Une commande le reçoit toujours ; une url seulement si elle cite ${SHA} ou ${SHORT}. */
export const readsVersion = (c: VerifyCheck): boolean =>
  c.command !== undefined || [c.url, c.contains].some((t) => t !== undefined && substitute(t, '') !== t);

type Bad = (what: string) => Error;

/** Recopie une sortie à l'identique (`to` absent : en silence) et passe son texte à `keep`. */
export function relayOutput(from: NodeJS.ReadableStream | null, to: NodeJS.WriteStream | null, keep: (text: string) => void): void {
  from?.on('data', (chunk: Buffer) => {
    to?.write(chunk);
    keep(chunk.toString('utf8'));
  });
}

/** Le motif d'échec d'une vérification `command`, vérifié à la lecture de cadence.yaml. */
function parseFailsOn(failsOn: unknown, where: string, bad: Bad): string {
  if (typeof failsOn !== 'string' || !failsOn.trim()) throw bad(`${where}.failsOn : expression régulière non vide attendue`);
  try {
    new RegExp(failsOn);
  } catch (e) {
    throw bad(`${where}.failsOn : expression régulière invalide (${(e as Error).message})`);
  }
  return failsOn;
}

function parseUrlCheck(v: Record<string, unknown>, where: string, bad: Bad): VerifyCheck {
  const { url, status, contains, failsOn } = v;
  if (failsOn !== undefined) throw bad(`${where}.failsOn : réservé à une vérification command (une url a contains et status)`);
  if (typeof url !== 'string') throw bad(`${where}.url : texte attendu`);
  if (status !== undefined && !Number.isInteger(status)) throw bad(`${where}.status : entier attendu`);
  if (contains !== undefined && typeof contains !== 'string') throw bad(`${where}.contains : texte attendu`);
  return { url, ...(status === undefined ? {} : { status: status as number }), ...(contains === undefined ? {} : { contains }) };
}

/** Une entrée de `deliver.verify` : `{ url, status?, contains? }` ou `{ command, failsOn? }`. */
export function parseCheck(v: unknown, i: number, bad: Bad): VerifyCheck {
  const where = `verify[${i + 1}]`;
  if (!v || typeof v !== 'object') throw bad(`${where} : { url } ou { command } attendu`);
  const { url, command, failsOn } = v as Record<string, unknown>;
  if ((url === undefined) === (command === undefined)) throw bad(`${where} : exactement un de url ou command`);
  if (command === undefined) return parseUrlCheck(v as Record<string, unknown>, where, bad);
  if (typeof command !== 'string' || !command.trim()) throw bad(`${where}.command : commande non vide attendue`);
  return failsOn === undefined ? { command } : { command, failsOn: parseFailsOn(failsOn, where, bad) };
}

/** `verifyInterval` (secondes) et `verifyAttempts` (entier ≥ 1) de `deliver`, absents quand la clé l'est. */
export function parseRetry(
  cfg: Record<string, unknown>,
  bad: Bad,
  seconds: (key: string, dflt: number) => number,
): Pick<DeliverConfig, 'verifyInterval' | 'verifyAttempts'> {
  const attempts = cfg.verifyAttempts;
  if (attempts !== undefined && (!Number.isInteger(attempts) || (attempts as number) < 1)) throw bad('verifyAttempts : entier ≥ 1 attendu');
  return {
    ...(cfg.verifyInterval === undefined ? {} : { verifyInterval: seconds('verifyInterval', POLL_VERIFY / 1000) }),
    ...(attempts === undefined ? {} : { verifyAttempts: attempts as number }),
  };
}

/** « réessayées toutes les 10 s pendant 300 s, 5 essais au plus » : la règle de réessai, telle que la simulation l'annonce. */
export function retryText(config: DeliverConfig): string {
  const every = config.verifyInterval ?? POLL_VERIFY / 1000;
  const n = config.verifyAttempts;
  return `réessayées toutes les ${every} s pendant ${config.verifyTimeout} s${n === undefined ? '' : `, ${n} essai${n > 1 ? 's' : ''} au plus`}`;
}

/** Première ligne de la sortie (sans séquences ANSI, 200 caractères au plus) où le motif d'échec apparaît, ou null. */
function failsOnLine(pattern: string, output: string): string | null {
  const re = new RegExp(pattern);
  const lines = output.replace(ANSI, '').split(/\r?\n|\r/);
  const hit = lines.find((l) => re.test(l));
  if (hit !== undefined) return hit.trim().slice(0, LINE_SHOWN);
  return re.test(output) ? '(motif trouvé sur plusieurs lignes)' : null;
}

/** Une vérification `command` : son code de sortie, puis son motif d'échec déclaré quand elle en a un. */
async function tryCommand(c: VerifyCheck & { command: string }, deps: CheckDeps, env: Record<string, string>, budgetMs: number): Promise<string | null> {
  if (c.failsOn === undefined) {
    const code = await deps.exec(c.command, env, budgetMs);
    return code === 0 ? null : codeText(code);
  }
  let output = '';
  const code = await deps.exec(c.command, env, budgetMs, (text) => {
    output = (output + text).slice(-FAILS_ON_KEPT);
  });
  if (code !== 0) return codeText(code);
  const line = failsOnLine(c.failsOn, output);
  return line === null ? null : `code 0, mais la sortie contient le motif d'échec ${c.failsOn} : « ${line} »`;
}

async function tryUrl(c: VerifyCheck, deps: CheckDeps, sha: string, budgetMs: number): Promise<string | null> {
  try {
    const res = await deps.fetch(substitute(c.url ?? '', sha), budgetMs);
    const want = c.status ?? 200;
    if (res.status !== want) return `statut ${res.status} (attendu ${want})`;
    if (c.contains !== undefined && !res.text.includes(substitute(c.contains, sha))) return `« ${substitute(c.contains, sha)} » absent de la réponse`;
    return null;
  } catch (e) {
    return `erreur réseau : ${(e as Error).message}`;
  }
}

/** Ce qu'un essai reçoit : le sha substitué, les variables, l'échéance commune et le délai de chaque essai. */
interface CheckRun {
  sha: string;
  env: Record<string, string>;
  /** Échéance (horloge de `deps.now`) au-delà de laquelle on ne réessaie plus. */
  until: number;
  /** Délai de chaque essai, en millisecondes. */
  attemptMs: () => number;
  /** La tête poussée dont la version est acceptée aussi, relue à chaque essai : un push pendant l'attente la change (L1201). */
  pushed?: () => PushedHead | null;
}

/** Comment une vérification est réessayée (L1072) : intervalle, nombre d'essais au plus, et l'essai en échec qu'on annonce. */
export interface RetryOpts {
  /** Millisecondes entre deux essais ; POLL_VERIFY par défaut. */
  intervalMs?: number;
  /** Essais au plus ; sans borne de nombre par défaut (le délai borne). */
  attempts?: number;
  /** Appelé après chaque essai en échec suivi d'un autre : numéro de l'essai, cause, attente avant le suivant. */
  onRetry?: (attempt: number, reason: string, waitMs: number) => void;
}

/** Les options de réessai lues dans `deliver` de cadence.yaml. */
export const retryOpts = (config: Pick<DeliverConfig, 'verifyInterval' | 'verifyAttempts'>): RetryOpts => ({
  intervalMs: (config.verifyInterval ?? POLL_VERIFY / 1000) * 1000,
  ...(config.verifyAttempts === undefined ? {} : { attempts: config.verifyAttempts }),
});

/**
 * Résultat d'une vérification réessayée : cause du dernier échec (null : effet attendu), essais joués, nombre d'essais épuisé,
 * et cause du premier essai quand il a échoué (null s'il a réussi).
 */
interface CheckOutcome {
  reason: string | null;
  tries: number;
  exhausted: boolean;
  first: string | null;
  /** La tête poussée à laquelle la vérification a passé ; null au sha demandé, ou en échec. */
  head: PushedHead | null;
}

/** Une vérification jouée à un sha : cause de l'échec, ou null. */
function tryAt(c: VerifyCheck, deps: CheckDeps, at: Pick<CheckRun, 'sha' | 'env'>, budget: number): Promise<string | null> {
  return c.command === undefined ? tryUrl(c, deps, at.sha, budget) : tryCommand({ ...c, command: c.command }, deps, at.env, budget);
}

/**
 * Un essai d'une vérification. Avec une tête acceptée, elle est jouée à la tête (ce que l'hôte finit par servir), puis au sha :
 * la moitié du délai au plus pour la tête, pour qu'une commande qui attend elle-même sa version laisse au sha sa chance.
 */
async function tryCheck(c: VerifyCheck, deps: CheckDeps, run: CheckRun): Promise<{ reason: string | null; head: PushedHead | null }> {
  const head = readsVersion(c) ? (run.pushed?.() ?? null) : null;
  const budget = run.attemptMs();
  if (!head) return { reason: await tryAt(c, deps, run, budget), head: null };
  const end = deps.now() + budget;
  const env = { ...run.env, CADENCE_SHA: head.sha, CADENCE_SHORT: head.sha.slice(0, 7) };
  const atHead = await tryAt(c, deps, { sha: head.sha, env }, Math.ceil(budget / 2));
  if (atHead === null) return { reason: null, head };
  const atSha = await tryAt(c, deps, run, Math.max(1, end - deps.now()));
  if (atSha === null) return { reason: null, head: null };
  const where = `à la ${headText(head)}, plan seul au-dessus`;
  return { reason: atSha === atHead ? `${atSha}, de même ${where}` : `${atSha} ; ${where} : ${atHead}`, head: null };
}

/**
 * UNE boucle de réessai, pour deliver et pour `cadence verify` : essaie, puis réessaie toutes les `intervalMs`
 * tant que `run.until` n'est pas atteint ni le nombre d'essais `attempts` épuisé. Rend la dernière cause
 * d'échec et le nombre d'essais, ou une cause null dès que l'effet est celui attendu.
 */
export async function retryCheck(c: VerifyCheck, deps: CheckDeps, run: CheckRun, opts: RetryOpts = {}): Promise<CheckOutcome> {
  const interval = opts.intervalMs ?? POLL_VERIFY;
  const max = opts.attempts ?? Infinity;
  let first: string | null = null;
  for (let tries = 1; ; tries++) {
    const { reason, head } = await tryCheck(c, deps, run);
    if (reason === null) return { reason, tries, exhausted: false, first, head };
    first ??= reason;
    if (tries >= max) return { reason, tries, exhausted: true, first, head };
    const left = run.until - deps.now();
    if (left <= 0) return { reason, tries, exhausted: false, first, head };
    // jamais au-delà du délai : une commande tuée « à l'échéance » peut rendre la main un rien avant elle
    const wait = Math.min(interval, left);
    opts.onRetry?.(tries, reason, wait);
    await deps.sleep(wait);
  }
}

/** Une vérification passée après un ou plusieurs essais en échec (L1072/t1) : le dernier essai fait foi, la ligne verte le dit. */
export interface Retried {
  /** « 1/4 » : la vérification parmi celles de deliver.verify. */
  which: string;
  /** L'essai qui a réussi (≥ 2). */
  tries: number;
  /** Cause du premier essai en échec. */
  first: string;
}

/** « au 2e essai de la vérification 1/4 : code 1 », les vérifications réessayées séparées par « ; ». */
const retriedText = (retried: Retried[]) => retried.map((r) => `au ${r.tries}e essai de la vérification ${r.which} : ${r.first}`).join(' ; ');

/** « — vérifié au 2e essai … » à la fin d'une ligne verte, rien quand chaque vérification a réussi au premier essai. */
export const retriedNote = (retried: Retried[]) => (retried.length ? ` — vérifié ${retriedText(retried)}` : '');

/** La ligne verte d'une livraison au sha demandé : `what` est « <sha court> en N s ». */
export function deliveredLine(checks: number, what: string, retried: Retried[]): string {
  if (retried.length) return `✓ livré et vérifié ${retriedText(retried)} — ${what}`;
  return `✓ livré${checks ? ' et vérifié' : ''} : ${what}`;
}
