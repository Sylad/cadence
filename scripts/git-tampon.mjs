// L1215 : l'aide git commun de src/ et scripts/. execFileSync et spawnSync gardent par défaut 1 Mio de sortie : au-delà, l'appel échoue
// (« spawnSync git ENOBUFS ») ou rend une sortie tronquée. Un plan de plus d'1 Mo (raf.yaml à 1 048 680 octets le 17-12) cassait ainsi
// npm run service et la release. Tout appel synchrone de git passe par ici, avec la même marge que src/git.ts (1 Gio) ;
// test/git-tampon-l1215.test.ts échoue si un execFileSync/spawnSync de git sans maxBuffer réapparaît. JavaScript sans dépendance ;
// sa déclaration est git-tampon.d.mts.
import { execFileSync, spawnSync } from 'node:child_process';

/** La sortie gardée d'un appel de git : 1 Gio, comme le journal complet d'un gros dépôt ou un plan de plusieurs Mo. */
export const GIT_MAX_BUFFER = 1024 * 1024 * 1024;

/** execFileSync('git', args, options) avec maxBuffer à GIT_MAX_BUFFER (jamais moins : une option plus petite est ignorée). */
export function gitSync(args, options = {}) {
  return execFileSync('git', args, { ...options, maxBuffer: Math.max(options.maxBuffer ?? 0, GIT_MAX_BUFFER) });
}

/** spawnSync('git', args, options) avec maxBuffer à GIT_MAX_BUFFER (jamais moins). */
export function gitSpawnSync(args, options = {}) {
  return spawnSync('git', args, { ...options, maxBuffer: Math.max(options.maxBuffer ?? 0, GIT_MAX_BUFFER) });
}
