// L865 (issue #76 du compte pro, absorbe L774) : deux cadence run du même dépôt qui finissent à quelques secondes d'écart. Le second lisait l'arbre principal
// pendant l'avance rapide du premier (« modifications non commitées » désignant les fichiers en cours d'écriture) ou trouvait son index.lock : refus-integration
// avec une porte verte, 4 fois sur 8 pendant L773. L'intégration (lecture de l'arbre principal, avance rapide, retrait du worktree) passe donc sous un verrou
// par dépôt, dans le dossier git commun (le même pour tous les worktrees) ; un verrou laissé par un mort ne tient rien (../verrou.ts). Un verrou git laissé par
// un autre outil (le lead qui commite son plan) est réessayé quelques fois avant de rendre le lot.
// L966 (vécu 30-11 : L965 rendu refus-integration) : un index.lock orphelin est retiré, un autre verrou git laissé nommé dans le refus avec son rm.
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { reessayerSurVerrou } from '../../../scripts/verrou-git-orphelin.mjs';
import { dormir } from '../processus.js';
import { prendreVerrou, rendreVerrou } from '../verrou.js';

/** Attente du verrou d'intégration tenu par un autre run vivant ; une intégration dure quelques secondes, au-delà le lot est rendu en le nommant. */
export const ATTENTE_INTEGRATION_MS = 120_000;
const PAS_MS = 200;
/** Nouveaux essais d'une commande git qui trouve un verrou git (index.lock, ref verrouillée) posé par un autre processus. */
export const ESSAIS_VERROU_GIT = 10;
const PAUSE_VERROU_GIT_MS = 500;
const VERROU_GIT = /index\.lock|cannot lock ref|Unable to create '[^']*\.lock'/i;

const attenteMax = (env: NodeJS.ProcessEnv) => {
  const n = env.CADENCE_INTEGRATION_ATTENTE_MS ? Number(env.CADENCE_INTEGRATION_ATTENTE_MS) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : ATTENTE_INTEGRATION_MS;
};
/** Le verrou d'intégration du dépôt : dans `git rev-parse --git-common-dir`, partagé par l'arbre principal et tous ses worktrees. */
export function fichierIntegration(repo: string): string {
  const d = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).stdout.trim() || '.git';
  return join(isAbsolute(d) ? d : join(repo, d), 'cadence-integration.verrou');
}

/** Joue `faire` sous le verrou d'intégration du dépôt ; attend un autre run qui le tient (dit une fois dans le journal), et rend `refus(raison)` au-delà de
 * l'attente bornée. Le verrou est rendu quoi qu'il arrive. */
export function sousVerrouIntegration<T>(repo: string, id: string, out: (l: string) => void, faire: () => T, refus: (raison: string) => T): T {
  const f = fichierIntegration(repo), max = attenteMax(process.env), debut = Date.now();
  let dit = false;
  for (let p = prendreVerrou(f, `integration ${id}`); p; p = prendreVerrou(f, `integration ${id}`)) {
    const qui = `${p.role || 'un autre processus'} (pid ${p.pid}${p.depuis ? `, depuis ${p.depuis}` : ''})`;
    if (Date.now() - debut >= max) {
      return refus(`verrou d'intégration de ${repo} tenu par ${qui} au-delà de ${Math.round(max / 1000)} s (L865). `
        + `Quand il est rendu : cadence run --reponse ${id} "intègre"`);
    }
    if (!dit) { out(`intégration : ${qui} intègre déjà dans ${repo}, attente de son verrou d'intégration (L865)`); dit = true; }
    dormir(PAS_MS);
  }
  if (dit) out(`intégration : verrou pris après ${Math.round((Date.now() - debut) / 1000)} s d'attente (L865)`);
  try { return faire(); } finally { rendreVerrou(f); }
}

/** Une commande git de l'arbre principal, rejouée quand elle échoue sur un verrou git posé par un autre processus (au plus ESSAIS_VERROU_GIT fois). L966 : un
 * index.lock orphelin est retiré, un verrou laissé nommé dans stderr avec la reprise du run `id` (la boucle vit dans scripts/verrou-git-orphelin.mjs). */
export function gitAvecReessai(cwd: string, args: string[], out: (l: string) => void, attendre: (ms: number) => void = dormir, id?: string): SpawnSyncReturns<string> {
  const o = { cwd, commande: args[0], out, attendre, essais: ESSAIS_VERROU_GIT, pause: PAUSE_VERROU_GIT_MS, motif: VERROU_GIT, id };
  return reessayerSurVerrou(() => spawnSync('git', args, { cwd, encoding: 'utf8' }), o);
}
