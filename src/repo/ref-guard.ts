// L1062 : la tenue d'une branche étendue à toute commande git qui la déplace (cherry-pick, merge, pull, rebase, revert, reset, update-ref…),
// pas seulement à `git commit` (le pre-commit de repo-held.ts). Le hook reference-transaction de git appelle `raf hook reference-transaction`
// dans l'état `prepared` avec les lignes « <ancien> <nouveau> <réf> » ; un refus annule toute la transaction (la branche ne bouge pas).
// Mesuré avec git 2.43 : merge et pull écrivent ORIG_HEAD avant de toucher l'arbre (refusés là, rien ne change) ; cherry-pick, revert, rebase,
// reset et checkout écrivent l'arbre avant la réf (refusés à HEAD : la branche ne bouge pas, l'arbre garde leur écriture, le message dit le geste).
import { basename } from 'node:path';
import { argvOf, parentOf } from '../hook/hook.js';
import { PROGRAM_COMMIT_VAR, tryGit } from '../git.js';
import { readPsProcs } from '../proc.js';
import { nommerFichiers } from '../../scripts/arbre-non-commite.mjs';
import { branchOf, type Holder, repoHolders, runFiles, since } from './repo-held.js';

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
function ancestry(pid = process.pid): number[] | null {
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

/** Les sous-commandes git parmi les ancêtres, de la plus proche (celle qui écrit la réf) à la plus lointaine (celle que l'on a tapée). */
export function gitCommands(chain: number[], read: (pid: number) => string[] | null = argvOf): string[] {
  return chain.flatMap((pid) => {
    const argv = read(pid);
    const sub = argv ? gitSubcommand(argv) : null;
    return sub ? [sub] : [];
  });
}

/** Ce que la garde sait de la commande en cours : ses ancêtres et ses sous-commandes git ; null : rien n'est lisible. */
interface Actor { chain: number[]; commands: string[] }

function currentActor(): Actor | null {
  const chain = ancestry();
  return chain ? { chain, commands: gitCommands(chain) } : null;
}

/** Une ligne qui déplace une branche tenue : la branche, son porteur, et si c'est l'annonce d'un merge (ORIG_HEAD, arbre encore intact). */
interface Move { line: RefLine; branch: string; holder: Holder; early: boolean }

/** La branche que vise la ligne : refs/heads/<b>, ou celle de HEAD (et d'ORIG_HEAD) dans l'arbre du hook. */
function targetBranch(line: RefLine, cwdBranch: () => string | null): string | null {
  if (line.ref.startsWith('refs/heads/')) return line.ref.slice('refs/heads/'.length);
  return line.ref === 'HEAD' || line.ref === 'ORIG_HEAD' ? cwdBranch() : null;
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

/** Le jugement d'une ligne qui vise `branch`, tenue par `holder` ; null : elle passe. */
function judgeLine(cwd: string, line: RefLine, branch: string, holder: Holder, nearest: string | undefined): Judged | null {
  if (line.ref === 'ORIG_HEAD') {
    // L'annonce d'un merge ou d'un pull, avant qu'il touche l'arbre ; un reset, un rebase ou un am l'écrivent aussi, mais après l'arbre :
    // ceux-là sont jugés à leur ligne HEAD, et `git reset --merge` (le geste qui rend l'arbre) passe.
    return holder.kind !== 'run' && nearest === 'merge' ? { move: { line, branch, holder, early: true }, shared: null } : null;
  }
  const current = tryGit(cwd, ['rev-parse', '-q', '--verify', `refs/heads/${branch}^{commit}`]);
  if (current === line.new) return null; // ne déplace rien
  const shared = holder.kind === 'run' ? sharedWithRun(cwd, holder, current, line.new) : null;
  return shared?.length === 0 ? null : { move: { line, branch, holder, early: false }, shared };
}

/** La première ligne refusée, ou null. */
function judge(cwd: string, lines: RefLine[], holders: Holder[], nearest: string | undefined): Judged | null {
  const cache: { branch?: string | null } = {};
  const cwdBranch = () => {
    if (!('branch' in cache)) cache.branch = branchOf(cwd);
    return cache.branch ?? null;
  };
  for (const line of lines) {
    const branch = targetBranch(line, cwdBranch);
    const holder = branch ? holders.find((h) => h.branch === branch) : undefined;
    const j = branch && holder ? judgeLine(cwd, line, branch, holder, nearest) : null;
    if (j) return j;
  }
  return null;
}

/** Le geste qui rend l'arbre, d'après la commande git qui a laissé son état (un `pull --rebase` laisse un rebase en cours). */
function undoOf(commands: string[]): string {
  const left = commands.find((c) => ['rebase', 'am', 'cherry-pick', 'revert'].includes(c));
  if (left === 'rebase' || left === 'am') return `\`git ${left} --abort\``;
  return `\`git reset --merge\`${left ? ` puis \`git ${left} --quit\`` : ''}`;
}

/** Ce que la commande refusée a laissé, et le geste qui le rend. */
function leftState(cwd: string, j: Judged, commands: string[]): string {
  if (j.move.early) return 'Rien n\'a changé, ni la branche ni l\'arbre.';
  const status = tryGit(cwd, ['status', '--porcelain', '--untracked-files=no']);
  if (!status) return `${j.move.branch} n'a pas bougé et l'arbre est propre.`;
  const typed = commands.at(-1);
  return `${j.move.branch} n'a pas bougé, mais l'arbre diffère de HEAD (${status.split('\n').length} fichier(s), git status) : `
    + `${typed ? `git ${typed}` : 'la commande'} écrit l'arbre avant la branche ; ${undoOf(commands)} le rend (tes changements non indexés restent).`;
}

/** Le refus et le geste (`text`) ; `passed` : la ligne dite quand PASS_HELD_ENV le laisse passer. */
interface RefRefusal { text: string; passed: string }

function refusalText(cwd: string, j: Judged, commands: string[]): RefRefusal {
  const { holder: h, branch } = j.move;
  const typed = commands.at(-1);
  const what = typed ? `git ${typed}` : `mise à jour de ${j.move.line.ref}`;
  const held = `la branche ${branch} est tenue par ${h.label} (pid ${h.pid}, depuis ${since(h)})`;
  const why = h.kind === 'run'
    ? ` sur des fichiers que le run touche aussi${j.shared ? ` : ${nommerFichiers(j.shared)}` : ''} — déplacer ${branch} ici lui ferait échouer son intégration.`
    : ` — déplacer ${branch} maintenant rendrait sa porte non probante.`;
  const wait = h.kind === 'run' ? 'cadence run --liste' : 'la fin de la porte';
  return {
    text: `${what} refusé : ${held}${why} ${leftState(cwd, j, commands)} `
      + `À faire : attendre sa fin (${wait}) puis rejouer la commande, ou intégrer sur une autre branche (git switch -c <branche>, ${what} là, `
      + `puis l'amener sur ${branch} après) ; le plan et le registre des demandes s'écrivent en attente (raf attente) ; ${PASS_HELD_ENV}=1 pour passer outre.`,
    passed: `${what} passé outre (${PASS_HELD_ENV}=1) : ${held}${why}`,
  };
}

/**
 * Le refus du hook reference-transaction (état `prepared`) quand une ligne déplace une branche tenue, avec le geste ; null sinon.
 * Passent : un programme (`PROGRAM_COMMIT_VAR`), `PASS_HELD_ENV=1` (que l'appelant dit), un porteur et ses descendants (l'intégration du run,
 * même sur une branche qu'un autre run tient, les commandes de la porte), un `git commit` tapé (le pre-commit l'a jugé, --no-verify compris), une ligne qui ne déplace pas la branche,
 * et sous un cadence run, un déplacement disjoint de ses fichiers. Ancêtres illisibles : tout passe.
 */
export function refRefusal(cwd: string, input: string, env: NodeJS.ProcessEnv, actor: () => Actor | null = currentActor): RefRefusal | null {
  if (env[PROGRAM_COMMIT_VAR]) return null;
  const holders = repoHolders(cwd);
  if (!holders.length) return null;
  const who = actor();
  if (!who) return null;
  // Un programme qui tient le dépôt (ou l'un de ses descendants) passe, même sur la branche qu'un autre tient : deux cadence run sur la même
  // cible s'intègrent l'un après l'autre, le second se rebase (la règle d'avant L1062) ; la garde vise le lead.
  if (holders.some((h) => who.chain.includes(Number(h.pid))) || who.commands.at(-1) === 'commit') return null;
  const j = judge(cwd, parseRefLines(input), holders, who.commands[0]);
  return j ? refusalText(cwd, j, who.commands) : null;
}
