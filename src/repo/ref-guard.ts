// L1062 : la tenue d'une branche étendue à toute commande git qui la déplace (cherry-pick, merge, pull, rebase, revert, reset, update-ref…),
// pas seulement à `git commit` (le pre-commit de repo-held.ts). Le hook reference-transaction de git appelle `raf hook reference-transaction`
// dans l'état `prepared` avec les lignes « <ancien> <nouveau> <réf> » ; un refus annule toute la transaction (la branche ne bouge pas).
// Mesuré avec git 2.43 (et 2.53, qui ne passe plus la ligne HEAD d'un commit mais passe les réfs symboliques et AUTO_MERGE) : merge et pull
// écrivent ORIG_HEAD avant de toucher l'arbre, en tête détachée aussi (refusés là, rien ne change) ; cherry-pick, revert, rebase, reset --mixed
// et checkout écrivent l'arbre avant la réf (refusés à HEAD : la branche ne bouge pas, l'arbre garde leur écriture, le message dit le geste) ;
// reset --soft n'écrit rien ; cherry-pick -n et merge --squash écrivent l'arbre sans déplacer de réf : rien à refuser, la porte en place les
// voit en relisant son arbre (verify-gate-sentinelle.ts).
import { realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { argvOf, parentOf } from '../hook/hook.js';
import { PROGRAM_COMMIT_VAR, tryGit } from '../git.js';
import { processStartedAt, readPsProcs } from '../proc.js';
import { nommerFichiers } from '../../scripts/arbre-non-commite.mjs';
import { branchOf, branchOfTree, type Holder, repoHolders, runFiles, since } from './repo-held.js';
import { gelActif, gelTexte } from './gel-release.js';

/** Posée à 1, elle laisse passer une commande git qui déplace une branche tenue (le pre-commit garde --no-verify). */
export const PASS_HELD_ENV = 'CADENCE_PASSER_TENUE';

const ZERO = /^0+$/;

/** Une ligne de l'entrée du hook reference-transaction. */
interface RefLine { old: string; new: string; ref: string }

export function parseRefLines(input: string): RefLine[] {
  return input.split('\n').flatMap((l) => {
    const [o, n, ref] = l.trim().split(/\s+/);
    return o && n && ref ? [{ old: o, new: n, ref }] : [];
  });
}

/**
 * Les pids du processus et de ses ancêtres (le git qui lance le hook, le programme qui a lancé git…) ; null s'ils sont illisibles :
 * la garde laisse alors passer (sans eux, le programme qui tient la branche ne se reconnaîtrait pas et son intégration serait refusée).
 */
export function ancestry(pid = process.pid): number[] | null {
  if (parentOf(pid) === null) {
    const ps = readPsProcs();
    if (!ps?.has(pid)) return null;
    const chain: number[] = [];
    for (let cur: number | undefined = pid; cur && cur > 1 && chain.length < 64; cur = ps.get(cur)?.ppid) chain.push(cur);
    return chain;
  }
  const chain: number[] = [];
  for (let cur: number | null = pid; cur !== null && chain.length < 64; cur = parentOf(cur)) chain.push(cur);
  return chain;
}

const VALUED = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix']);

/** La sous-commande d'une ligne de commande git (`git -C x cherry-pick …` → cherry-pick, `git-merge` → merge) ; null si ce n'est pas git. */
export function gitSubcommand(argv: string[]): string | null {
  const name = basename(argv[0] ?? '');
  if (name.startsWith('git-')) return name.slice(4);
  if (name !== 'git') return null;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (VALUED.has(a)) i++;
    else if (!a.startsWith('-')) return a;
  }
  return null;
}

/** Les commandes git parmi les ancêtres (pid et sous-commande), de la plus proche (celle qui écrit la réf) à la plus lointaine (celle que l'on a tapée). */
function gitCalls(chain: number[], read: (pid: number) => string[] | null): { pid: number; sub: string; argv: string[] }[] {
  return chain.flatMap((pid) => {
    const argv = read(pid);
    const sub = argv ? gitSubcommand(argv) : null;
    return argv && sub ? [{ pid, sub, argv }] : [];
  });
}

/** Les sous-commandes git parmi les ancêtres, de la plus proche (celle qui écrit la réf) à la plus lointaine (celle que l'on a tapée). */
export function gitCommands(chain: number[], read: (pid: number) => string[] | null = argvOf): string[] {
  return gitCalls(chain, read).map((c) => c.sub);
}

/**
 * Ce que la garde sait de la commande en cours : ses ancêtres, ses sous-commandes git, et l'heure où la commande tapée a démarré (`typedStart`,
 * ms ; null si illisible) ; null : rien n'est lisible.
 */
interface Actor { chain: number[]; commands: string[]; typedStart?: number | null; typedArgv?: string[] }

function currentActor(): Actor | null {
  const chain = ancestry();
  if (!chain) return null;
  const calls = gitCalls(chain, argvOf);
  const typed = calls.at(-1);
  return { chain, commands: calls.map((c) => c.sub), typedStart: typed ? processStartedAt(typed.pid) : null, typedArgv: typed?.argv };
}

/**
 * Une ligne qui déplace une branche tenue : la branche (vide : HEAD détaché), son porteur, si c'est l'annonce d'un merge (ORIG_HEAD, arbre encore
 * intact), et `tree` : visée parce qu'elle touche l'arbre d'une porte en place (HEAD de cet arbre, ou la branche qu'il porte), pas parce que sa
 * branche est la branche tenue.
 */
interface Move { line: RefLine; branch: string; holder: Holder; early: boolean; tree: boolean }

/** Ce que la garde lit de l'arbre où tourne la commande, une fois chacun : sa branche, sa racine réelle. */
interface Here { branch: () => string | null; tree: () => string | null }

function once<T>(f: () => T): () => T {
  let v: { x: T } | undefined;
  return () => {
    v ??= { x: f() };
    return v.x;
  };
}

/** La racine réelle (liens résolus) de l'arbre de `cwd` ; null hors dépôt. */
function realTop(cwd: string): string | null {
  const top = tryGit(cwd, ['rev-parse', '--show-toplevel']);
  try {
    return top ? realpathSync(top) : null;
  } catch {
    return null;
  }
}

const hereOf = (cwd: string): Here => ({ branch: once(() => branchOf(cwd)), tree: once(() => realTop(cwd)) });

type Target = Omit<Move, 'line' | 'early'>;

/**
 * Le porteur que vise la ligne : celui de la branche (refs/heads/<b>, ou celle de HEAD et d'ORIG_HEAD dans l'arbre du hook), sinon la porte
 * dont c'est l'arbre (HEAD ou ORIG_HEAD écrits dans son arbre, même détaché ; la branche que son arbre porte maintenant, prise par
 * `git switch -c` après son départ) ; null : la ligne passe.
 */
function targetOf(line: RefLine, holders: Holder[], here: Here): Target | null {
  const byBranch = (b: string | null): Target | null => {
    const holder = b ? holders.find((h) => h.branch === b) : undefined;
    return b && holder ? { branch: b, holder, tree: false } : null;
  };
  if (line.ref.startsWith('refs/heads/')) {
    const b = line.ref.slice('refs/heads/'.length);
    const gate = holders.find((h) => h.arbre && branchOfTree(h.arbre) === b);
    return byBranch(b) ?? (gate ? { branch: b, holder: gate, tree: true } : null);
  }
  if (line.ref !== 'HEAD' && line.ref !== 'ORIG_HEAD') return null;
  const tree = here.tree();
  const gate = tree ? holders.find((h) => h.arbre === tree) : undefined;
  return byBranch(here.branch()) ?? (gate ? { branch: here.branch() ?? '', holder: gate, tree: true } : null);
}

/** Les fichiers que change le déplacement de `from` à `to` ; null si illisibles (suppression de la branche, objet absent). */
function movedFiles(cwd: string, from: string | null, to: string): string[] | null {
  if (!from || ZERO.test(to)) return null;
  const out = tryGit(cwd, ['diff', '--name-only', '--no-renames', '-z', from, to]);
  return out === null ? null : out.split('\0').filter(Boolean);
}

/** Les fichiers communs au déplacement et au run ; [] : disjoints, la ligne passe (le run se rebase dessus, comme pour un commit). */
function sharedWithRun(cwd: string, h: Holder, from: string | null, to: string): string[] | null {
  const run = runFiles(h);
  const moved = run ? movedFiles(cwd, from, to) : null;
  return run && moved ? moved.filter((f) => run.has(f)) : null;
}

interface Judged { move: Move; shared: string[] | null }

/** Le jugement d'une ligne qui vise `target` ; null : elle passe. */
function judgeLine(cwd: string, line: RefLine, target: Target, nearest: string | undefined): Judged | null {
  const { holder } = target;
  if (line.ref === 'ORIG_HEAD') {
    // L'annonce d'un merge ou d'un pull, avant qu'il touche l'arbre ; un reset, un rebase ou un am l'écrivent aussi, mais après l'arbre :
    // ceux-là sont jugés à leur ligne HEAD, et `git reset --merge` (le geste qui rend l'arbre) passe.
    return holder.kind !== 'run' && nearest === 'merge' ? { move: { ...target, line, early: true }, shared: null } : null;
  }
  // en tête détachée (arbre d'une porte), le commit que porte HEAD ; sinon la branche
  const current = tryGit(cwd, ['rev-parse', '-q', '--verify', `${target.branch ? `refs/heads/${target.branch}` : 'HEAD'}^{commit}`]);
  if (current === line.new) return null; // ne déplace rien
  const shared = holder.kind === 'run' ? sharedWithRun(cwd, holder, current, line.new) : null;
  return shared?.length === 0 ? null : { move: { ...target, line, early: false }, shared };
}

const SYMBOLIC = 'ref:';

/**
 * La ligne à juger, ou null si elle passe sans jugement. git 2.45+ passe aussi les mises à jour de réf symbolique (« <ancien> ref:refs/heads/main
 * HEAD ») : rattacher HEAD à une branche ne la déplace pas (git rebase --abort le fait pour rendre main ; mesuré avec git 2.53, il était refusé),
 * seule cette ligne-là passe. Sur une autre réf (`git symbolic-ref refs/heads/main refs/heads/x` : « <sha> ref:refs/heads/x refs/heads/main »),
 * la branche pointerait sur le commit de la cible (revue L1064) : la ligne est jugée sur ce commit ; cible sans commit, la valeur « ref:… »
 * reste, différente de tout sha.
 */
function commitLine(cwd: string, line: RefLine): RefLine | null {
  const symbolic = line.new.startsWith(SYMBOLIC);
  if (line.ref === 'HEAD' && (symbolic || line.old.startsWith(SYMBOLIC))) return null;
  if (!symbolic) return line;
  const commit = tryGit(cwd, ['rev-parse', '-q', '--verify', `${line.new.slice(SYMBOLIC.length)}^{commit}`]);
  return commit ? { ...line, new: commit } : line;
}

/** Un `git commit` parti à `start` (ms) a-t-il passé son pre-commit avec la tenue de `h` déjà là ? Départ illisible : oui (la règle d'avant). */
const judgedByPreCommit = (start: number | null, h: Holder): boolean => start === null || start > Date.parse(h.since);

/**
 * La première ligne refusée, ou null. `typedCommit` : l'heure de départ d'un `git commit` tapé (undefined pour une autre commande) ; sa ligne
 * sur une branche tenue depuis avant son départ passe (son pre-commit l'a jugée, --no-verify compris) ; dans l'arbre d'une porte, ou sur une
 * branche tenue depuis après son départ (ouvert dans l'éditeur avant la tenue), elle est jugée : le pre-commit ne l'a pas vue.
 */
function judge(cwd: string, lines: RefLine[], holders: Holder[], nearest: string | undefined, typedCommit: number | null | undefined): Judged | null {
  const here = hereOf(cwd);
  for (const raw of lines) {
    const line = commitLine(cwd, raw);
    if (!line) continue;
    const target = targetOf(line, holders, here);
    const preCommitted = target !== null && typedCommit !== undefined && !target.tree && judgedByPreCommit(typedCommit, target.holder);
    const j = target && !preCommitted ? judgeLine(cwd, line, target, nearest) : null;
    if (j) return j;
  }
  return null;
}

/**
 * Le geste qui rend l'arbre, d'après la commande git qui a laissé son état (un `pull --rebase` laisse un rebase en cours) et les arguments de
 * celle tapée : un `git reset` (--mixed, le mode par défaut) n'a écrit que l'index, `git reset` le rend (`--merge` refuse : l'arbre de travail
 * diffère de l'index) ; --hard, --keep et --merge ont écrit l'arbre, `git reset --merge` le rend.
 */
function undoOf(commands: string[], typedArgv: string[] = []): string {
  const left = commands.find((c) => ['rebase', 'am', 'cherry-pick', 'revert'].includes(c));
  if (left === 'rebase' || left === 'am') return `\`git ${left} --abort\``;
  if (!left && commands.at(-1) === 'reset' && !typedArgv.some((a) => ['--hard', '--keep', '--merge'].includes(a))) return '`git reset`';
  return `\`git reset --merge\`${left ? ` puis \`git ${left} --quit\`` : ''}`;
}

/** La commande tourne-t-elle dans l'arbre que lit la porte `h` ? */
const inGateTree = (cwd: string, h: Holder): boolean => h.arbre !== undefined && realTop(cwd) === h.arbre;

/**
 * Ce que la commande refusée a laissé, et le geste qui le rend ; dans l'arbre d'une porte, ce qu'elle en verra : elle relit son arbre pendant ses
 * étapes, une écriture même rendue la fait finir non probante (verify-gate-sentinelle.ts).
 */
function leftState(cwd: string, j: Judged, who: Actor): string {
  const { commands } = who;
  if (j.move.early) return 'Rien n\'a changé, ni la branche ni l\'arbre.';
  const where = j.move.branch || 'HEAD';
  const typed = commands.at(-1);
  if (typed === 'commit') return `${where} n'a pas bougé : le commit n'est pas fait, ses changements restent dans l'index (git status).`;
  const status = tryGit(cwd, ['status', '--porcelain', '--untracked-files=no']);
  const seen = j.move.holder.kind !== 'run' && inGateTree(cwd, j.move.holder);
  if (!status) return `${where} n'a pas bougé et l'arbre est propre${seen ? ' : la porte n\'a rien vu' : ''}.`;
  return `${where} n'a pas bougé, mais l'arbre diffère de HEAD (${status.split('\n').length} fichier(s), git status) : `
    + `${typed ? `git ${typed}` : 'la commande'} écrit l'arbre avant la branche ; ${undoOf(commands, who.typedArgv)} le rend (tes changements non indexés restent)`
    + `${seen ? ' ; la porte a pu lire cette écriture : elle finira non probante, la rejouer une fois l\'arbre rendu' : ''}.`;
}

/** Le refus et le geste (`text`) ; `passed` : la ligne dite quand PASS_HELD_ENV le laisse passer. */
interface RefRefusal { text: string; passed: string }

/** Qui tient, et ce que déplacer ici gâcherait. */
function heldWhy(j: Judged): string {
  const { holder: h, branch, tree } = j.move;
  const by = `${h.label} (pid ${h.pid}, depuis ${since(h)})`;
  if (tree) return `l'arbre ${h.arbre} est celui de ${by}, ${h.branch ? `qui tient ${h.branch}` : 'en tête détachée'} — y changer HEAD rendrait sa porte non probante.`;
  const held = `la branche ${branch} est tenue par ${by}`;
  return h.kind === 'run'
    ? `${held} sur des fichiers que le run touche aussi${j.shared ? ` : ${nommerFichiers(j.shared)}` : ''} — déplacer ${branch} ici lui ferait échouer son intégration.`
    : `${held} — déplacer ${branch} maintenant rendrait sa porte non probante.`;
}

/**
 * Revue L1109, défaut 1 : le refus fait à l'intégration d'un cadence run (le porteur `run`), qui devient le détail de son `refus-integration`. Le geste
 * est la reprise du run, pas une commande git rejouée à la main : un merge --ff-only fait à la main laisserait le run non clos (sous-tâches ouvertes,
 * branche gardée).
 */
function runRefusal(cwd: string, j: Judged, who: Actor, run: Holder): RefRefusal {
  const typed = who.commands.at(-1);
  const what = typed ? `git ${typed}` : `mise à jour de ${j.move.line.ref}`;
  const id = /^cadence run (\S+)$/.exec(run.label)?.[1];
  const reprise = id ? `cadence run --reponse ${id} "intègre"` : `cadence run --reponse <id> "intègre" (id : cadence run --liste)`;
  return {
    text: `${what} refusé : ${heldWhy(j)} ${leftState(cwd, j, who)} À faire : rien à la main — le run finit en refus-integration, son worktree et sa branche `
      + `gardés ; une fois la porte finie, ${reprise} l'intègre et le clôt (un git merge rejoué à la main le laisserait non clos).`,
    passed: `${what} passé outre (${PASS_HELD_ENV}=1) : ${heldWhy(j)}`,
  };
}

function refusalText(cwd: string, j: Judged, who: Actor, run?: Holder): RefRefusal {
  if (run) return runRefusal(cwd, j, who, run);
  const { commands, typedStart } = who;
  const { holder: h, branch } = j.move;
  const typed = commands.at(-1);
  const what = typed ? `git ${typed}` : `mise à jour de ${j.move.line.ref}`;
  const late = typed === 'commit' && typedStart !== undefined && !judgedByPreCommit(typedStart, h);
  const why = `${heldWhy(j)}${late ? ` (${what} commencé avant la tenue : le pre-commit ne l'a pas jugé)` : ''}`;
  const wait = h.kind === 'run' ? 'cadence run --liste' : 'la fin de la porte';
  // Un autre worktree, jamais `git switch -c` : dans l'arbre d'une porte, changer de branche puis y intégrer écrit l'arbre qu'elle lit (revue bde3787f).
  const onto = branch || h.branch || '<branche tenue>';
  return {
    text: `${what} refusé : ${why} ${leftState(cwd, j, who)} `
      + `À faire : attendre sa fin (${wait}) puis rejouer la commande, ou intégrer dans un autre worktree (git worktree add -b <branche> <dossier> ${onto}, `
      + `${what} dans <dossier>, puis l'amener sur ${onto} après) ; le plan et le registre des demandes s'écrivent en attente (raf attente) ; `
      + `${PASS_HELD_ENV}=1 pour passer outre.`,
    passed: `${what} passé outre (${PASS_HELD_ENV}=1) : ${why}`,
  };
}

/**
 * Le refus du hook reference-transaction (état `prepared`) quand une ligne déplace une branche tenue, ou HEAD dans l'arbre d'une porte en place,
 * avec le geste ; null sinon.
 * Passent : un programme (`PROGRAM_COMMIT_VAR`), `PASS_HELD_ENV=1` (que l'appelant dit), un porteur et ses descendants (l'intégration du run,
 * même sur une branche qu'un autre run tient, mais pas dans l'arbre d'une autre porte en place, L1109 ; les commandes de la porte), un `git commit`
 * tapé après la tenue (le pre-commit l'a jugé, --no-verify compris ; pas dans l'arbre d'une porte, que le pre-commit ne connaît pas), une ligne
 * qui ne déplace pas la branche,
 * et sous un cadence run, un déplacement disjoint de ses fichiers. Ancêtres illisibles : tout passe.
 */
export function refRefusal(cwd: string, input: string, env: NodeJS.ProcessEnv, actor: () => Actor | null = currentActor): RefRefusal | null {
  if (env[PROGRAM_COMMIT_VAR]) return null;
  const holders = repoHolders(cwd);
  if (!holders.length) return null;
  const who = actor();
  if (!who) return null;
  // Un programme qui tient le dépôt (ou l'un de ses descendants) passe, même sur la branche qu'un autre tient : deux cadence run sur la même
  // cible s'intègrent l'un après l'autre, le second se rebase (la règle d'avant L1062) ; la garde vise le lead. L1109 : sauf sur l'arbre d'une
  // porte jouée en place par un autre (`arbre`) : l'avance rapide d'un run l'y rendrait non probante ; merge et fetch y sont refusés avant l'arbre.
  const own = holders.filter((h) => who.chain.includes(Number(h.pid)));
  const run = own.find((h) => h.kind === 'run');
  const gele = run ? gelRefusal(cwd, input, who, run) : null;
  if (gele) return gele;
  const judged = own.length ? holders.filter((h) => h.arbre !== undefined && !own.includes(h)) : holders;
  if (!judged.length) return null;
  const typedCommit = who.commands.at(-1) === 'commit' ? (who.typedStart ?? null) : undefined;
  const j = judge(cwd, parseRefLines(input), judged, who.commands[0], typedCommit);
  return j ? refusalText(cwd, j, who, own.find((h) => h.kind === 'run')) : null;
}

/**
 * L1112 : la branche que gèle `cadence release` (src/repo/gel-release.ts), déplacée par l'intégration d'un cadence run (son avance rapide, ou
 * l'update-ref de sa cible depuis son worktree) : refusée avant l'arbre comme sur une branche tenue, jusqu'au push du tag. Le lead n'est pas gelé.
 * L1228 : sous un gel posé à la main, gelActif rend le gel que la release a écrit à côté (sa branche), pas le fichier manuel muet.
 */
function gelRefusal(cwd: string, input: string, who: Actor, run: Holder): RefRefusal | null {
  const g = gelActif(cwd, new Date());
  if (!g?.gel?.branche) return null;
  const release: Holder = { pid: g.gel.pid, kind: 'release', label: g.gel.label, branch: g.gel.branche, since: g.gel.since };
  const j = judge(cwd, parseRefLines(input), [release], who.commands[0], undefined);
  if (!j) return null;
  const typed = who.commands.at(-1);
  const what = typed ? `git ${typed}` : `mise à jour de ${j.move.line.ref}`;
  const why = `la branche ${j.move.branch} est gelée par ${gelTexte(g.gel)} jusqu'au push du tag v${g.gel.version} — l'intégration d'un run `
    + `y déplacerait HEAD pendant la publication et rendrait sa porte non probante (gel : ${g.fichier}).`;
  const id = /^cadence run (\S+)$/.exec(run.label)?.[1];
  const reprise = id ? `cadence run --reponse ${id} "intègre"` : `cadence run --reponse <id> "intègre" (id : cadence run --liste)`;
  return {
    text: `${what} refusé : ${why} ${leftState(cwd, j, who)} À faire : rien à la main — le run finit en refus-integration, son worktree et sa branche `
      + `gardés ; une fois le tag v${g.gel.version} poussé, ${reprise} l'intègre et le clôt.`,
    passed: `${what} passé outre (${PASS_HELD_ENV}=1) : ${why}`,
  };
}
