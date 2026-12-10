// L1123 : la fin d'un run `cadence run --sans-integration` dont la porte est verte. Ni avance rapide de la cible ni retrait du worktree : les commits
// restent sur la branche du run, que le lead revoit puis intègre à la main (comme un run délégué, D-57) ; --liste et --clore le traitent ensuite comme
// tout run fini sans intégration (L745, v2/src/run/clore.ts). JavaScript, comme scripts/options-run.mjs : le budget de lignes de v2/src (R29).
import { execFileSync } from 'node:child_process';

/** La première ligne du détail : la branche à revoir, ses commits absents de la cible, la cible inchangée, et la suite. */
export function ligneSansIntegration(e, commits) {
  return `fini sans intégration, branche ${e.branche} à revoir : ${commits} commit${commits > 1 ? 's' : ''} absent${commits > 1 ? 's' : ''} de ${e.cible}, `
    + `laissée inchangée (--sans-integration, L1123) ; après la revue, intégrer la branche à la main puis : cadence run --clore ${e.id}`;
}

/** Les champs de l'état d'un run lancé avec --sans-integration (gardés pour --reponse) ; rien sans l'option. */
export const champsSansIntegration = (sans) => (sans ? { sans_integration: true } : {});

/**
 * Après la porte verte et la boucle de revue (`b`, ce que rend passeBoucle) : un run --sans-integration finit ici. Pose l'état `fini-sans-integration`
 * et son détail (la ligne de la branche, puis ce que `p.detail()` dit à relire : le détail d'un run intégré), puis rend `p.fin()`. Tout autre run, ou
 * une boucle qui n'a pas fini (`rejouer`, un état rendu), rend `b` tel quel. `cible` : le commit de la cible sur lequel la porte a jugé le run.
 */
export function laisserCible(e, cible, p, b) {
  if (b !== 'suite' || !e.sans_integration) return b;
  const commits = Number(execFileSync('git', ['rev-list', '--count', `${cible}..HEAD`], { cwd: e.worktree, encoding: 'utf8' }).trim());
  e.etat = 'fini-sans-integration';
  e.detail = [ligneSansIntegration(e, commits), p.detail?.()].filter(Boolean).join('\n');
  return p.fin();
}

/** --liste (v2/src/run/clore.ts) : l'état d'un run fini, non intégré à la main ; un run fini sans intégration dit sa branche à revoir. */
export const etatAReviser = (e, vu) => (vu === 'fini-sans-integration' ? `${vu} (L1123) : branche ${e.branche} à revoir` : vu);
