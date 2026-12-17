// L1112 : `cadence release` gèle le projet (src/repo/gel-release.ts) avant sa première écriture : aucune intégration automatique (moteur, avance
// rapide d'un cadence run) ne déplace plus HEAD pendant la publication ; la porte du commit de version reste celle du sha poussé.
import { tryGit } from '../git.js';
import { RafError } from '../plan/plan.js';
import { leverGel, poserGel } from '../repo/gel-release.js';
import { integrationVivante } from '../repo/integration-moteur.js';

/** Le sha de HEAD, lu avant que la release lise le dépôt ; null tant qu'il n'a aucun commit. */
export const teteAvant = (root: string): string | null => tryGit(root, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']);

/**
 * Pose le gel de `version` sur la branche courante, PUIS lit la marque d'intégration du moteur (l'ordre de L1109 : l'un voit l'autre) et relit
 * HEAD. Le moteur qui intègre, ou HEAD qui a bougé depuis `avant` (une intégration finie entre la lecture du dépôt et le gel) : refus, rien écrit.
 * `reprise` (--suite sans niveau) : le gel est rafraîchi, la tête n'est pas comparée (la préparation a écrit, le lead a pu commiter).
 */
export function gelerLaRelease(root: string, version: string, o: { avant: string | null; now: Date; reprise?: boolean }): void {
  const branche = tryGit(root, ['symbolic-ref', '-q', '--short', 'HEAD']) ?? '';
  poserGel(root, version, branche, o.now);
  const m = integrationVivante(root);
  if (m) {
    throw new RafError(`release : ${m.label} (pid ${m.pid}, depuis ${m.since}) dans ${root} — HEAD y bouge pendant son report ; `
      + `${o.reprise ? 'aucune étape jouée' : 'rien n\'est écrit'}, relancer ${o.reprise ? 'cadence release --suite' : 'cadence release'} à sa fin `
      + '(quelques minutes, tests ciblés compris ; le gel posé, le moteur n\'en commence plus d\'autre)');
  }
  const apres = teteAvant(root);
  if (!o.reprise && o.avant !== null && apres !== o.avant) {
    throw new RafError(`release : HEAD est passé de ${o.avant.slice(0, 7)} à ${apres?.slice(0, 7) ?? 'rien'} pendant la lecture du dépôt `
      + '(une intégration finie juste avant le gel) ; rien n\'est écrit, relancer cadence release');
  }
}

/** La release refusée avant d'écrire : son gel est retiré (celui de ce processus seulement), le moteur reprend au passage suivant. */
export const degelerSansEcrit = (root: string, version: string): void => leverGel(root, version);

/** La publication poussée (code 0 de --suite) : le gel de `version` est retiré, quel que soit le processus qui l'a posé. */
export const degelerApresPush = (root: string, version: string): void => leverGel(root, version, true);

/**
 * La reprise (--suite sans niveau) d'une release préparée, déjà lue : son gel rafraîchi (`now` : la marque de publication ; sans elle, aucun gel),
 * `jouer` joué, le gel retiré au code 0 (poussée) ; un refus le laisse (les fichiers de version sont écrits).
 */
export function gelDeLaReprise(root: string, version: string, now: Date | undefined, jouer: () => number): number {
  if (now) gelerLaRelease(root, version, { avant: null, now, reprise: true });
  const code = jouer();
  if (code === 0 && now) degelerApresPush(root, version);
  return code;
}
