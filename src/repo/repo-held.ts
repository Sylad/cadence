// Dépôt tenu : pendant qu'un programme (cadence run, porte jouée dans l'arbre principal) va intégrer ou lire une branche, le lead n'y commite pas.
// Le programme pose un fichier dans <git-common-dir>/cadence/tenu/ ; le pre-commit refuse un commit sur cette branche (et le hook
// reference-transaction toute commande git qui la déplace, L1062, ref-guard.ts), et
// `raf add|note|start|done|review|ux|demande` mettent leur écriture dans .cadence/plan-en-attente.yaml, que le programme fait appliquer
// (`raf attente appliquer`) une fois le dépôt rendu.
// Le format du fichier est partagé avec v2/src/run/run.ts, qui l'écrit lui-même (v2 ne lit pas src/) : { pid, start?, kind, label, branch, since }.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { nommerFichiers, PLAN_EN_ATTENTE } from '../../scripts/arbre-non-commite.mjs';
import { gitCommonDir, PROGRAM_COMMIT_VAR, tryGit } from '../git.js';
import { holderAlive } from '../porte/lock.js';
import { RafError } from '../plan/plan.js';
import { planLockHeld, withPlanLock } from '../plan/plan-lock.js';
import { processStart } from '../proc.js';
import { sharedStateDir } from '../session/state.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

export const HELD_DIR = 'tenu';
export const PENDING_PLAN = PLAN_EN_ATTENTE;
const PENDING_LOCK = 'plan-en-attente.lock';
/** Les écritures mises en attente sur une branche tenue, telles que les messages les nomment (toute écriture du plan, drop, todo, status… comprises). */
const DEFERRED_WRITES = 'les écritures de raf (add, note, start, done, drop, todo, status, review, ux, demande…)';

/**
 * `worktree` : le worktree d'un cadence run ; le run ne tient alors que les fichiers qu'il y touche. Sans lui (porte dans l'arbre principal), toute la branche.
 * `lot` : le lot du run, dont il clôt en s'intégrant les sous-tâches nommées par sa demande et déclarées par ses commits.
 * `lots` (L1346) : tous les lots d'une fournée, porteur en premier ; chacun se clôt comme `lot`.
 * `arbre` : l'arbre d'une porte en place (chemin réel de sa racine), qu'elle lit (L1062, revue bde3787f) : HEAD n'y bouge pas, quelle que soit la
 * branche qu'il porte (une branche prise par `git switch -c` après le départ de la porte, ou aucune : `branch` vide en tête détachée).
 */
export interface Holder {
  pid: number; start?: string; kind: string; label: string; branch: string; since: string; worktree?: string; lot?: string; lots?: string[]; arbre?: string;
}
/** Une écriture en attente ; `prevu` : l'id qu'un `raf add` sans --id aurait reçu à la mise en attente, comparé à l'application (L828). */
export interface PendingWrite { date: string; tenu: string; argv: string[]; prevu?: string }

const heldDir = (root: string) => join(sharedStateDir(root), HELD_DIR);

/** La branche où un commit fait dans `cwd` atterrirait ; null en tête détachée ou hors dépôt. */
export const branchOf = (cwd: string): string | null => tryGit(cwd, ['symbolic-ref', '-q', '--short', 'HEAD'])?.trim() || null;

/**
 * Tient la branche courante de `root` et son arbre (`arbre`) pour ce processus ; rend la fonction qui la libère. En tête détachée, l'arbre seul
 * (`branch` vide : aucune branche n'est tenue, HEAD ne bouge pas dans cet arbre).
 */
export function holdRepo(root: string, kind: string, label: string): () => void {
  const top = tryGit(root, ['rev-parse', '--show-toplevel']);
  if (!top) return () => {};
  const file = join(heldDir(root), `${kind}-${process.pid}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({
    pid: process.pid, start: processStart(process.pid) ?? undefined, kind, label, branch: branchOf(root) ?? '', since: new Date().toISOString(),
    arbre: realpathSync(top),
  } satisfies Holder));
  return () => rmSync(file, { force: true });
}

/** Les programmes vivants qui tiennent le dépôt ; un fichier d'un processus mort est retiré au passage, sauf `prune: false` (une lecture qui n'écrit rien,
 * `cadence suivant`). */
export function repoHolders(root: string, prune = true): Holder[] {
  const dir = join(gitCommonDir(root), 'cadence', HELD_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
    let h: Holder;
    try {
      h = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Holder;
    } catch {
      return [];
    }
    if (holderAlive(Number(h.pid), h.start)) return [h];
    if (prune) rmSync(join(dir, f), { force: true });
    return [];
  });
}

/**
 * L1109 : la porte jouée en place (`verify.inPlace: true`) qui lit l'arbre principal de `repo` (son `arbre`, ou la branche que cet arbre porte),
 * ou null. Un programme qui va y déplacer HEAD (l'intégration du moteur) l'attend : la garde laisse passer ses commits, et la porte finirait non probante.
 */
export function gateInPlace(repo: string): Holder | null {
  const top = tryGit(repo, ['rev-parse', '--show-toplevel'])?.trim();
  if (!top) return null;
  let tree: string;
  try {
    tree = realpathSync(top);
  } catch {
    return null;
  }
  const branch = branchOf(repo);
  return repoHolders(repo, false).find((h) => h.arbre !== undefined && (h.arbre === tree || (!!branch && h.branch === branch))) ?? null;
}

/** Le programme qui tient la branche où `cwd` écrit, ou null. */
export function holderHere(cwd: string): Holder | null {
  const branch = branchOf(cwd);
  return branch ? (repoHolders(cwd).find((h) => h.branch === branch) ?? null) : null;
}

export const since = (h: Holder) => h.since.slice(11, 16);

/** Qui applique l'attente : cadence run en rendant le dépôt ; après une porte, la prochaine écriture de raf ou `raf attente appliquer`. */
const applier = (h: Holder) => (h.kind === 'run' ? 'appliqué par le run quand il rend le dépôt' : 'appliqué à la première écriture de raf après sa fin, ou par raf attente appliquer');

/**
 * Git lancé dans un autre arbre que celui d'un hook, sans les variables GIT_* que git donne au hook (GIT_DIR, GIT_INDEX_FILE désignent l'arbre
 * du hook) ; sa sortie, ou null s'il échoue.
 */
function gitElsewhere(cwd: string, args: string[]): string | null {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const r = gitSpawnSync(args, { cwd, env, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}

/** La branche que porte l'arbre `tree` (celui d'une porte, lu depuis le hook d'un autre arbre) ; null en tête détachée ou s'il est illisible. */
export const branchOfTree = (tree: string): string | null => gitElsewhere(tree, ['symbolic-ref', '-q', '--short', 'HEAD'])?.trim() || null;

/**
 * Issue #70 : les fichiers qu'un cadence run touche, lus dans son worktree au moment du commit du lead : ceux qu'il change depuis la branche tenue
 * (depuis leur ancêtre commun : après un rebase, pas ceux des commits de la branche), commités ou non, et ses fichiers non suivis ; null si illisible.
 * Git est appelé sans les variables GIT_* du hook (GIT_INDEX_FILE désigne l'index de l'arbre principal).
 */
export function runFiles(h: Holder): Set<string> | null {
  if (!h.worktree || !existsSync(h.worktree)) return null;
  const g = (...a: string[]) => gitElsewhere(h.worktree!, a);
  const base = g('merge-base', h.branch, 'HEAD')?.trim();
  const diff = base ? g('diff', '--name-only', '--no-renames', '-z', base) : null, others = g('ls-files', '--others', '--exclude-standard', '-z');
  return diff === null || others === null ? null : new Set(`${diff}\0${others}`.split('\0').filter(Boolean));
}

/**
 * Les fichiers qui retiennent une écriture de raf — tous (null) pour une porte jouée dans l'arbre principal ou un run aux fichiers illisibles ;
 * pour un cadence run qui a dit son worktree, ceux qu'il touche (la règle de commitRefusal). Une écriture dont le côté (le plan, le registre des
 * demandes) n'en touche aucun passe tout de suite : son commit sur la branche tenue passerait aussi, et le run se rebase dessus à l'intégration.
 */
export function retainingFiles(h: Holder): Set<string> | null {
  return h.kind === 'run' ? runFiles(h) : null;
}

/** Une écriture de `side` est-elle retenue par ces fichiers (ceux de retainingFiles) ? */
export const retains = (files: Set<string> | null, side: (f: string) => boolean): boolean => files === null || [...files].some(side);

/** Les fichiers du commit en cours (index du hook : `GIT_INDEX_FILE` d'un `commit -a` compris) ; null si illisible. */
function stagedFiles(cwd: string, env: NodeJS.ProcessEnv): string[] | null {
  const r = gitSpawnSync(['diff', '--cached', '--name-only', '--no-renames', '-z'], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\0').filter(Boolean) : null;
}

/**
 * Le refus du pre-commit quand la branche du commit est tenue, avec le geste à faire ; null si elle est libre ou si le commit est celui d'un programme
 * (`commitAsProgram`).
 * Tenue par un cadence run qui a dit son worktree, seul un commit qui touche un fichier du run est refusé ; un commit disjoint passe, le run se rebase
 * dessus à l'intégration. Fichiers du run ou du commit illisibles : toute la branche.
 */
export function commitRefusal(cwd: string, env: NodeJS.ProcessEnv = {}): string | null {
  if (env[PROGRAM_COMMIT_VAR]) return null;
  const h = holderHere(cwd);
  if (!h) return null;
  const run = h.kind === 'run' ? runFiles(h) : null, staged = run ? stagedFiles(cwd, env) : null;
  const communs = run && staged ? staged.filter((f) => run.has(f)) : null;
  if (communs && !communs.length) return null;
  const tenue = `commit refusé : la branche ${h.branch} est tenue par ${h.label} (pid ${h.pid}, depuis ${since(h)})`;
  const quoi = communs ? ` sur les fichiers que le run touche aussi : ${nommerFichiers(communs)} — un commit de ces fichiers ici lui ferait échouer son intégration. `
    : ' — un commit ici lui ferait échouer son intégration en avance rapide ou rendrait sa porte non probante. ';
  return `${tenue}${quoi}À faire : pour le plan et le registre des demandes, ${DEFERRED_WRITES} écrivent dans ${PENDING_PLAN}, ${applier(h)} (\`raf attente\` le montre) ; `
    + `${communs ? 'commiter à part les fichiers que le run ne touche pas (ils passent) ; pour ceux-là, ' : 'pour un autre changement, '}attendre sa fin (cadence run --liste) puis commiter, ou le commiter sur une autre branche ; --no-verify pour passer outre`;
}

/** Le fichier d'attente du dépôt ; jamais suivi par git (ajouté à info/exclude à la première écriture). */
const pendingFile = (root: string) => join(root, PENDING_PLAN);

export function readPending(root: string): PendingWrite[] {
  const f = pendingFile(root);
  if (!existsSync(f)) return [];
  return (parse(readFileSync(f, 'utf8')) as PendingWrite[] | null) ?? [];
}

/**
 * Ajout et application passent sous le même verrou : un ajout fait pendant une application attend qu'elle finisse au lieu d'être
 * effacé par elle, et deux applications concurrentes ne jouent pas deux fois la même écriture (la seconde relit le fichier vidé par la première).
 */
function withPendingLock<T>(root: string, fn: () => T): T {
  mkdirSync(dirname(pendingFile(root)), { recursive: true });
  // Le verrou vit dans l'état commun du dépôt, hors de l'arbre : jamais vu par git status ni par une porte.
  const dir = sharedStateDir(root);
  mkdirSync(dir, { recursive: true });
  return withPlanLock(join(dir, PENDING_LOCK), (m) => new RafError(m.replace('plan tenu', 'plan en attente tenu')), fn);
}

/**
 * Une écriture de l'attente est-elle en cours dans `root` (`raf attente appliquer`, ou une mise en attente) ? Le verrou reste posé pendant toute
 * l'application : chaque écriture est jouée et commitée avant que le fichier d'attente soit réécrit, à la fin (revue L1100). Lecture seule.
 */
export function pendingBusy(root: string): boolean {
  return planLockHeld(join(gitCommonDir(root), 'cadence', PENDING_LOCK));
}

const PENDING_HEADER = `# Écritures du plan et du registre des demandes mises en attente pendant que le dépôt était tenu (L695, L722) : \`raf attente appliquer\` les joue dans l'ordre.\n`;

/** Écrit l'attente (sous le verrou de l'appelant) et l'exclut de git : le fichier n'est jamais vu par git status ni par une porte. */
function writePending(root: string, all: PendingWrite[]): void {
  writeFileSync(pendingFile(root), `${PENDING_HEADER}${stringify(all)}`);
  const exclude = join(gitCommonDir(root), 'info', 'exclude');
  const line = `/${PENDING_PLAN}`;
  if (!existsSync(exclude) || !readFileSync(exclude, 'utf8').split('\n').includes(line)) {
    mkdirSync(dirname(exclude), { recursive: true });
    appendFileSync(exclude, `${existsSync(exclude) && !readFileSync(exclude, 'utf8').endsWith('\n') ? '\n' : ''}${line}\n`);
  }
}

/**
 * Met une écriture de `raf` en attente ; rend la ligne qui le dit. `argv` peut se lire sur l'attente déjà là, sous le même verrou (le D-n
 * réservé par `raf demande new` ne peut pas être pris deux fois par deux mises en attente concurrentes).
 */
export function deferPlanWrite(
  root: string, h: Holder, argvOf: string[] | ((pending: PendingWrite[]) => string[]), now: Date, prevu?: string,
): string {
  let argv: string[] = [];
  const all = withPendingLock(root, () => {
    const pending = readPending(root);
    argv = typeof argvOf === 'function' ? argvOf(pending) : argvOf;
    const next = [...pending, { date: now.toISOString(), tenu: h.label, argv, ...(prevu === undefined ? {} : { prevu }) }];
    writePending(root, next);
    return next;
  });
  return `mis en attente : raf ${argv.join(' ')} — la branche ${h.branch} est tenue par ${h.label} (pid ${h.pid}) ; écrit dans ${PENDING_PLAN}, ${applier(h)} (${all.length} en attente)`;
}

/**
 * Complète sur place, sous le verrou de l'attente, la première écriture que `completer` reconnaît (il en rend les nouveaux mots, null pour les autres) ;
 * faux quand aucune : elle a été appliquée entre-temps.
 */
export function completePending(root: string, completer: (argv: string[]) => string[] | null): boolean {
  return withPendingLock(root, () => {
    const pending = readPending(root);
    for (const w of pending) {
      const argv = completer(w.argv);
      if (!argv) continue;
      w.argv = argv;
      writePending(root, pending);
      return true;
    }
    return false;
  });
}

/**
 * Une écriture jouée qui échoue, et ce que raf en a dit (sa ligne d'erreur, sans le « raf: » de tête). `stop` : la suite doit attendre aussi (une
 * écriture jouée avant elle pour elle, dont le commit de plan est refusé, L1110) — elle reste en attente, les suivantes y restent sans être jouées.
 */
interface PendingFailure { echec: string; stop?: string }

/**
 * Une écriture retirée de l'attente sans être jouée ni commitée (plan en lecture seule, sans objet, verdict périmé) : elle n'est pas comptée
 * appliquée, la ligne de fin la compte à part (L1207 : « 1 écriture(s) appliquée(s) — chacune commitée » quand rien n'était écrit).
 */
export const ECARTEE = Object.freeze({ ecartee: true as const });
type PendingDiscard = typeof ECARTEE;

type PendingResult = number | string | PendingFailure | PendingDiscard;
type PendingPlay = (argv: string[], later: PendingWrite[], w: PendingWrite) => PendingResult;

/** `w` dépend-elle de `avant`, restée en échec plus tôt dans la passe (un `raf demande D-n …` derrière le `demande new` qui réserve D-n) ? */
type PendingRetained = (w: PendingWrite, avant: PendingWrite) => boolean;

/**
 * Joue `all` par passes ; chaque passe rejoue les écritures que la précédente a laissées en échec, tant qu'elle en fait passer ou en écarte une.
 * Rend le nombre jouées, celui des écartées (ECARTEE, L1207), ce qui reste (échouées, retenues, et celles d'après un arrêt), l'erreur de chaque
 * échouée, la raison d'un arrêt (commit refusé) et, pour chaque retenue, l'échouée qui la retient : elle n'est pas jouée tant que celle-ci n'est pas passée. Partagé avec l'essai de la mise en attente (m4).
 */
export function playUntilStuck(all: PendingWrite[], raf: PendingPlay, retained: PendingRetained = () => false):
  { done: number; ecartees: number; queue: PendingWrite[]; failed: Map<PendingWrite, string>; held: Map<PendingWrite, PendingWrite>; stop: string | null } {
  const failed = new Map<PendingWrite, string>(), held = new Map<PendingWrite, PendingWrite>();
  const state: PassState = { done: 0, ecartees: 0, stop: null };
  let queue = all, progress = true;
  while (queue.length && progress && state.stop === null) {
    const before = state.done + state.ecartees;
    queue = playPass(queue, raf, { failed, held, retained }, state);
    progress = state.done + state.ecartees > before;
  }
  return { done: state.done, ecartees: state.ecartees, queue, failed, held, stop: state.stop };
}

/** Ce qu'une suite de passes a fait : jouées (`done`), écartées sans rien écrire (`ecartees`, L1207), la raison d'arrêter la suite. */
interface PassState { done: number; ecartees: number; stop: string | null }

interface PassMemo { failed: Map<PendingWrite, string>; held: Map<PendingWrite, PendingWrite>; retained: PendingRetained }

/** `w` dépend-elle d'une restée en échec plus tôt dans la passe (`kept`) ? Le note dans `m.held`. */
function heldBehind(w: PendingWrite, kept: PendingWrite[], m: PassMemo): boolean {
  const by = kept.find((f) => !m.held.has(f) && m.failed.has(f) && m.retained(w, f));
  if (by) m.held.set(w, by);
  else m.held.delete(w);
  return by !== undefined;
}

/** L'erreur d'une écriture jouée qui échoue (`{ echec }` ou un code non nul) ; null quand elle passe (0, ou jouée avec une raison d'arrêt). */
const failureOf = (r: PendingResult): string | null =>
  (typeof r === 'object' ? ('echec' in r ? r.echec : null) : typeof r === 'number' && r !== 0 ? `code ${r}` : null);

/** La raison d'arrêter la suite : celle d'une écriture jouée (une chaîne) ou d'une échouée qui la donne (`{ echec, stop }`) ; null sinon. */
const stopOf = (r: PendingResult): string | null => (typeof r === 'string' ? r : typeof r === 'object' && 'echec' in r ? r.stop ?? null : null);

/** Une passe : rend les écritures à garder (échouées, retenues derrière une échouée, puis toutes celles d'après un arrêt), dans leur ordre. */
function playPass(queue: PendingWrite[], raf: PendingPlay, m: PassMemo, state: PassState): PendingWrite[] {
  const next: PendingWrite[] = [];
  for (const [i, w] of queue.entries()) {
    const r = state.stop === null && !heldBehind(w, next, m) ? raf(w.argv, queue.slice(i + 1), w) : null;
    const echec = r === null ? null : failureOf(r);
    state.stop = (r === null ? null : stopOf(r)) ?? state.stop;
    if (r === null || echec !== null) {
      if (echec !== null) m.failed.set(w, echec);
      next.push(w);
      continue;
    }
    m.failed.delete(w);
    state[r === ECARTEE ? 'ecartees' : 'done']++;
  }
  return next;
}

/**
 * Joue les écritures en attente dans l'ordre. Une écriture qui échoue ne retient pas celles qui la suivent (sinon un `raf done` refusé pour une
 * sous-tâche ouverte garde en attente toutes les écritures d'après, sans que la fin du run le dise) ; elle reste en attente, et elle est rejouée
 * une fois les autres passées, tant qu'une passe en fait passer au moins une (une écriture qui dépend d'une suivante passe ainsi à la passe d'après).
 * `retained` dit qu'une écriture dépend d'une restée en échec avant elle ; elle n'est pas jouée et reste derrière elle.
 * `first` : des écritures à jouer avant l'attente (les sous-tâches qu'un run de correction clôt), gardées en attente si elles échouent.
 * `raf` reçoit aussi les écritures qui suivent : il peut les réécrire (celles qui visent un D-n réservé puis renuméroté), et la réécriture
 * reste dans l'attente si l'une échoue. Il rend 0, un code ou `{ echec }` quand l'écriture échoue ; `ECARTEE` quand il la retire sans la jouer
 * (comptée à part, L1207) ; une raison (chaîne) quand elle est jouée mais que la
 * suite doit attendre (son commit de plan refusé) : elle est retirée de l'attente, les suivantes y restent sans être jouées. `doneNote` dit ce que
 * deviennent les écritures jouées ; sans elle, la ligne n'en dit rien. Ces trois-là sont les options `o`.
 */
export function applyPending(root: string, raf: PendingPlay, out: (l: string) => void,
  o: { doneNote?: () => string; first?: PendingWrite[]; retained?: PendingRetained } = {}): number {
  const { done, ecartees, left, halt, failed } = withPendingLock(root, () => {
    const all = [...(o.first ?? []), ...readPending(root)];
    const played = playUntilStuck(all, raf, o.retained);
    const rest = all.filter((w) => played.queue.includes(w));
    if (rest.length === 0) rmSync(pendingFile(root), { force: true });
    else writePending(root, rest);
    return { done: played.done, ecartees: played.ecartees, left: rest, halt: played.stop, failed: leftWhy(rest, played) };
  });
  if (done === 0 && ecartees === 0 && left.length === 0) {
    out('rien en attente (déjà appliqué)');
    return 0;
  }
  const why = [halt, ...failed.map((f) => `${f.held ? 'retenue' : 'échec'} de raf ${f.w.argv.join(' ')}`)].filter(Boolean).join(' ; ');
  const discarded = ecartees ? `, ${ecartees} écartée(s) (retirée(s) sans rien écrire)` : '';
  out(`plan en attente : ${done} écriture(s) appliquée(s)${discarded}${left.length ? `, ${left.length} restée(s) en attente (${why})` : ''}${done ? note(o.doneNote?.() ?? '') : ''}`);
  for (const f of failed) out(`  raf ${f.w.argv.join(' ')} : ${f.why}`);
  if (failed.length) out(`  à régler, puis raf attente appliquer (raf attente les liste ; ${failed.length > 1 ? 'elles restent' : 'elle reste'} en attente jusque-là)`);
  return left.length ? 1 : 0;
}

/** Les restées qui ont une raison : leur erreur, ou l'échouée qui les retient ; pas celles d'après un arrêt, que l'arrêt dit. */
function leftWhy(
  rest: PendingWrite[], played: { failed: Map<PendingWrite, string>; held: Map<PendingWrite, PendingWrite> },
): { w: PendingWrite; why: string; held: boolean }[] {
  return rest.flatMap((w): { w: PendingWrite; why: string; held: boolean }[] => {
    const by = played.held.get(w);
    if (by) return [{ w, why: `retenue derrière raf ${by.argv.join(' ')}, restée en échec, dont elle dépend`, held: true }];
    const e = played.failed.get(w);
    return e === undefined ? [] : [{ w, why: e, held: false }];
  });
}

const note = (s: string) => (s ? ` — ${s}` : '');

/** Les fichiers que l'arbre de `root` n'a pas commités, hors plan en attente, et la ligne qui les nomme ; lecture partagée avec cadence run (v2). */
export { fichiersNonCommites as uncommittedFiles, nommerFichiers as namedFiles } from '../../scripts/arbre-non-commite.mjs';
