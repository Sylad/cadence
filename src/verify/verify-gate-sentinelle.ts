// L1062, revue bde3787f : une porte en place lit l'arbre principal pendant ses étapes. Une commande du lead peut y écrire puis le rendre avant la
// fin (un cherry-pick refusé par la garde après avoir écrit l'arbre, puis `git reset --merge` ; un `cherry-pick -n`, qui ne déplace aucune réf) :
// la relecture de fin le voit propre, au sha, alors que les étapes ont pu lire l'écriture. La sentinelle relit HEAD et l'état de l'arbre pendant
// les étapes (chaque seconde, et dès que git réécrit l'index ou HEAD) et retient la première différence vue : la porte finit alors non probante.
import { type FSWatcher, watch } from 'node:fs';
import { tryGit } from '../git.js';

/** Intervalle de relecture : une écriture laissée plus longtemps est toujours vue, même sans événement du système de fichiers. */
const SENTINEL_INTERVAL_MS = 1_000;

interface Sentinel {
  /** La première différence vue depuis le départ, relue une dernière fois, dite comme un changement de l'arbre (« l'arbre principal a été écrit
   * (à 20:31:05 : A  b.txt) puis rendu ») ; null : aucune. */
  moved(): string | null;
  stop(): void;
}

/**
 * Ce qui diffère du sha dans l'arbre de `repo` : HEAD ailleurs, ou des fichiers suivis changés (index ou arbre) ; null si rien, ou illisible
 * (la relecture de fin le dit). `--no-optional-locks` : la relecture ne prend jamais le verrou de l'index, qu'une commande du lead attend.
 */
function drift(repo: string, sha: string): string | null {
  const head = tryGit(repo, ['rev-parse', '-q', '--verify', 'HEAD']);
  const status = tryGit(repo, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no']);
  if (head === null || status === null) return null;
  const parts = [...(head === sha ? [] : [`HEAD à ${head.slice(0, 7)}`]), ...(status ? status.split('\n').slice(0, 5) : [])];
  const more = status.split('\n').length > 5 ? ` et ${status.split('\n').length - 5} autre(s)` : '';
  return parts.length ? `${parts.join(', ')}${more}` : null;
}

const hhmmss = (d: Date) => d.toTimeString().slice(0, 8);

/** Lance la relecture de l'arbre de `repo` (au `sha` de la porte) ; l'index et HEAD de son dossier git sont surveillés. */
export function watchGateTree(repo: string, sha: string, o: { now?: () => Date; intervalMs?: number } = {}): Sentinel {
  const gitDir = tryGit(repo, ['rev-parse', '--absolute-git-dir']);
  let first: string | null = null;
  const check = () => {
    if (first !== null) return;
    const d = drift(repo, sha);
    if (d !== null) first = `écrit (à ${hhmmss((o.now ?? (() => new Date()))())} : ${d})`;
  };
  check();
  const timer = setInterval(check, o.intervalMs ?? SENTINEL_INTERVAL_MS);
  timer.unref();
  let watcher: FSWatcher | null = null;
  try {
    watcher = gitDir ? watch(gitDir, (_e, f) => { if (f === 'index' || f === 'HEAD') check(); }) : null;
    watcher?.on('error', () => watcher?.close());
  } catch {
    watcher = null; // sans événements, la relecture à intervalle reste
  }
  return {
    moved: () => {
      check();
      return first === null ? null : `l'arbre principal a été ${first} puis rendu`;
    },
    stop: () => {
      clearInterval(timer);
      watcher?.close();
    },
  };
}
