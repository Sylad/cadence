import { execFileSync } from 'node:child_process';

/** Un appel de gh sans réponse au-delà est une panne, jamais une attente sans fin. */
const GH_TIMEOUT = 60_000;

/** gh n'est pas installé : le remède n'est pas l'accès. */
export class GhAbsent extends Error {}

/** `gh` joué dans `root` ; rend sa sortie standard, lève avec la cause (gh absent, sans réponse, ou les premières lignes de son erreur). */
export const ghReel = (root: string) => (args: string[]): string => {
  try {
    return execFileSync('gh', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: GH_TIMEOUT });
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === 'ENOENT') throw new GhAbsent('gh introuvable (https://cli.github.com)');
    if (err.code === 'ETIMEDOUT') throw new Error(`gh sans réponse après ${GH_TIMEOUT / 1000} s`);
    throw new Error(String(err.stderr || err.message).trim().split('\n').slice(0, 3).join(' '));
  }
};
