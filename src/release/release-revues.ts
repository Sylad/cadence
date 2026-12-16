// L1099 (D-57) : `cadence release` ne publie pas tant qu'un lot dont un commit est dans l'intervalle depuis le dernier tag n'a pas de revue
// conforme. Vécu 07-12 : banc relancé pour la 3.1.0 alors que main portait ~10 lots non relus intégrés par le moteur.
import { readCommits, tryGit } from '../git.js';
import { RafError } from '../plan/plan.js';
import { unreviewedCommits, type ReviewGuard } from '../push/push-review.js';

const SEMVER_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/**
 * Le dernier tag de version publié dans l'histoire de HEAD : le plus haut `vX.Y.Z` (exact, sans suffixe — un `v3.3.0-rc1` n'est pas une
 * publication) ancêtre de HEAD, hors `exclude` (le tag provisoire de la version en cours, posé sur HEAD à la reprise). null sans tag.
 */
export function dernierTag(root: string, exclude?: string): string | null {
  const tags = (tryGit(root, ['tag', '--merged', 'HEAD', '--list', 'v*']) ?? '').split('\n').map((t) => t.trim())
    .filter((t) => SEMVER_TAG.test(t) && t !== exclude);
  const rang = (t: string) => SEMVER_TAG.exec(t)!.slice(1).map(Number);
  tags.sort((a, b) => {
    const [x, y] = [rang(a), rang(b)];
    return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
  });
  return tags.at(-1) ?? null;
}

/**
 * Lève quand un lot a, dans `<dernier tag>..HEAD`, un commit sans revue conforme postérieure (jugé comme au push : `raf review` qui a relu ce commit
 * ou un descendant, ou sa copie rebasée ; un verdict « non conforme » ne couvre rien), ou quand un commit cite un lot d'un projet frère qu'on ne
 * sait pas juger. Le message nomme chaque lot, ses commits et le geste qui note le verdict. `guard` est lu à l'appel (plan relu à chaque garde :
 * une revue notée entre la préparation et la reprise compte, un lot intégré entre-temps aussi) ; null : le projet n'a pas de plan.
 * Un plan illisible refuse aussi. Sans revue exigée par le projet (ni `reviewSince`, ni `porte.verdict`), rien n'est vérifié, comme au push.
 */
export function refuserLotsNonRelus(root: string, guard: () => ReviewGuard | null, version: string): void {
  let g: ReviewGuard | null;
  try {
    g = guard();
  } catch (e) {
    // Un plan ou une config illisibles ne disent pas quels lots sont relus : la garde se ferme, jamais ne s'ouvre.
    throw new RafError(`release : ${version} non publiée — le plan ne se lit pas, les revues des lots de l'intervalle ne sont pas vérifiées (${(e as Error).message.split('\n')[0]}) ; corriger le plan`);
  }
  if (!g) return;
  const head = tryGit(root, ['rev-parse', '--verify', '-q', 'HEAD']);
  if (!head) return;
  const tag = dernierTag(root, `v${version}`);
  const range = tag ? `${tag}..${head}` : head;
  // `readCommits` rend [] sur une panne de git : une liste vide passerait pour « tout est relu ». L'intervalle se vérifie d'abord.
  if (tryGit(root, ['rev-list', '--count', range]) === null) throw new RafError(`release : ${version} non publiée — l'intervalle ${range} ne se lit pas dans git, les revues des lots ne sont pas vérifiées`);
  const u = unreviewedCommits(g, readCommits(root, { range: [range] }), head);
  if (!u || (u.byLot.size === 0 && u.unjudged.length === 0)) return;
  const depuis = tag ? `depuis ${tag}` : 'dans l\'histoire de HEAD (aucun tag vX.Y.Z)';
  if (u.unjudged.length) {
    throw new RafError(`release : ${version} non publiée — des commits ${depuis} citent un lot d'un projet frère introuvable : ${u.unjudged.join(' ; ')} ; corriger le sujet (« type(L<n> <projet>): … ») ou relire ce lot dans son projet`);
  }
  const lots = [...u.byLot].map(([lot, cs]) => `${lot} (${cs.map((c) => c.sha.slice(0, 7)).join(', ')}${u.nonConforming.has(lot) ? ' ; relu non conforme' : ''})`);
  throw new RafError(`release : ${version} non publiée — ${lots.length} lot${lots.length > 1 ? 's ont' : ' a'} des commits ${depuis} sans revue conforme (D-57) : ${lots.join(', ')} ; relire puis noter le verdict : ${[...u.gestures.values()].join(' ; ')}`);
}

/** La garde des lots relus, levée comme les autres refus de la release ; sans garde (appel direct, tests), rien n'est vérifié. */
export function garderRevues(root: string, guard: (() => ReviewGuard | null) | undefined, version: string): void {
  if (guard) refuserLotsNonRelus(root, guard, version);
}

/** La même garde juste avant le push de `--suite` : le refus en texte (la suite retire le tag et s'arrête), null quand tout est relu. */
export function refusRevues(root: string, guard: (() => ReviewGuard | null) | undefined, version: string): string | null {
  try {
    garderRevues(root, guard, version);
    return null;
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).replace(/^release : /, '');
  }
}
