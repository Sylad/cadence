// L1309 : la note d'un modèle varie d'un passage à l'autre. Un cas noté par un modèle et rouge ne refuse le lot que s'il fait moins bien que main,
// rejoué au même moment avec la même commande. Vécu 30-12 : livrer-sh-sans-bloc rouge puis vert sans changement (L1130, L1124), rouge à l'entrée
// de L1293 sur deux lignes sans rapport.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { git, tryGit } from './git.js';

/** Vrai quand un grader du cas est jugé par un modèle (`type: llm` ou `baseline`). */
export function gradedByModel(caseDir: string): boolean {
  const graders = join(caseDir, 'graders');
  if (!existsSync(graders)) return false;
  return readdirSync(graders).some((f) => f.endsWith('.md') && ['llm', 'baseline'].includes(graderType(readFileSync(join(graders, f), 'utf8'))));
}

/** Le `type` de l'en-tête YAML d'un grader, lu ligne à ligne quand le YAML est invalide ; vide sans en-tête. */
function graderType(text: string): string {
  const header = /^---\r?\n([\s\S]*?)^---\s*$/m.exec(text);
  if (!header || header.index !== 0) return '';
  try {
    return String((parse(header[1]!) as { type?: unknown } | null)?.type ?? '');
  } catch {
    return /^type:[ \t]*["']?([\w-]+)/m.exec(header[1]!)?.[1] ?? '';
  }
}

/** Le point de départ du lot : le parent de son plus ancien commit dans l'histoire de HEAD ; null quand il n'y en a pas. */
export function startOfLot(root: string, commits: string[]): string | null {
  const history = tryGit(root, ['rev-list', '--topo-order', 'HEAD'])?.split('\n') ?? [];
  const mine = new Set(commits);
  const oldest = history.reverse().find((sha) => mine.has(sha));
  return oldest ? tryGit(root, ['rev-parse', '--verify', '-q', `${oldest}^`]) || null : null;
}

/**
 * Joue `play` dans une copie jetable de `base`, avec le cas (question et graders) et la commande du dépôt : seul le contenu que le cas juge
 * diffère. La copie est retirée quoi qu'il arrive.
 */
export function onBase<T>(root: string, base: string, harness: string[], play: (copy: string) => T): T {
  const copy = mkdtempSync(join(tmpdir(), 'cadence-eval-base-'));
  try {
    git(root, ['worktree', 'add', '--detach', '--force', copy, base]);
    for (const path of harness.filter((p) => existsSync(join(root, p)))) {
      rmSync(join(copy, path), { recursive: true, force: true });
      mkdirSync(dirname(join(copy, path)), { recursive: true });
      cpSync(join(root, path), join(copy, path), { recursive: true });
    }
    return play(copy);
  } finally {
    tryGit(root, ['worktree', 'remove', '--force', copy]);
    rmSync(copy, { recursive: true, force: true });
  }
}

/** Un seul essai d'écart s'explique par l'aléa : il en faut 2 sur 3 (L1309). */
const GAP = 2 / 3;

/** Vrai quand le lot réussit au moins 2 essais sur 3 de moins que main. */
export const worseThan = (lot: number | null, base: number | null): boolean => (base ?? 0) - (lot ?? 0) >= GAP - 1e-9;
