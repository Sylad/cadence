// L1099 (D-57) : `cadence release` ne publie pas tant qu'un lot dont un commit est dans l'intervalle depuis le dernier tag n'a pas de revue
// conforme. Vécu 07-12 : banc relancé pour la 3.1.0 alors que main portait ~10 lots non relus intégrés par le moteur.
import { readCommits, tryGit, type Commit } from '../git.js';
import { RafError } from '../plan/plan.js';
import { unreviewedCommits, type ReviewGuard } from '../push/push-review.js';

const SEMVER_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/**
 * Le dernier tag de version publié dans l'histoire de HEAD : le plus haut `vX.Y.Z` (exact, sans suffixe — un `v3.3.0-rc1` n'est pas une
 * publication) ancêtre de HEAD, hors `exclude` (le tag provisoire de la version en cours, posé sur HEAD à la reprise). null sans tag.
 */
export function dernierTag(root: string, exclude?: string): string | null {
  return borne(root, exclude).tag;
}

/**
 * La borne de l'intervalle à juger et les tags écartés : un tag local qu'aucune branche distante connue ne contient n'a pas été publié (le tag provisoire
 * d'une release dont le push a échoué, revue L1099) ; il ne borne rien, sans quoi les lots d'avant lui échapperaient au contrôle. Sans aucune branche
 * distante connue (dépôt sans remote, jamais poussé), on ne sait pas : chaque tag compte. Une panne de git écarte le tag : la borne recule, la garde juge plus.
 */
export function borne(root: string, exclude?: string): { tag: string | null; ecartes: string[] } {
  const tags = (tryGit(root, ['tag', '--merged', 'HEAD', '--list', 'v*']) ?? '').split('\n').map((t) => t.trim())
    .filter((t) => SEMVER_TAG.test(t) && t !== exclude);
  const rang = (t: string) => SEMVER_TAG.exec(t)!.slice(1).map(Number);
  tags.sort((a, b) => {
    const [x, y] = [rang(b), rang(a)];
    return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
  });
  const distantes = tryGit(root, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes']);
  const publie = (t: string) => distantes === ''
    || !!tryGit(root, ['for-each-ref', '--count=1', '--format=%(refname)', '--contains', `${t}^{commit}`, 'refs/remotes']);
  const ecartes: string[] = [];
  for (const t of tags) {
    if (publie(t)) return { tag: t, ecartes };
    ecartes.push(t);
  }
  return { tag: null, ecartes };
}

/**
 * Lève quand un lot a, dans `<dernier tag>..HEAD`, un commit sans revue conforme postérieure (jugé comme au push : `raf review` qui a relu ce commit
 * ou un descendant, ou sa copie rebasée ; un verdict « non conforme » ne couvre rien), ou quand un commit cite un lot d'un projet frère qu'on ne
 * sait pas juger. Le message nomme chaque lot, ses commits et le geste qui note le verdict. `guard` est lu à l'appel (plan relu à chaque garde :
 * une revue notée entre la préparation et la reprise compte, un lot intégré entre-temps aussi) ; null : le projet n'a pas de plan.
 * Un plan illisible refuse aussi. Sans revue exigée par le projet (ni `reviewSince`, ni `porte.verdict`), rien n'est vérifié, comme au push.
 */
export function refuserLotsNonRelus(root: string, guard: () => ReviewGuard | null, version: string): void {
  const non = `release : ${version} non publiée`;
  let g: ReviewGuard | null;
  try {
    g = guard();
  } catch (e) {
    // Un plan ou une config illisibles ne disent pas quels lots sont relus : la garde se ferme, jamais ne s'ouvre. Le message nomme le fichier fautif.
    throw new RafError(`${non} — revues des lots de l'intervalle non vérifiées : ${(e as Error).message.split('\n')[0]}`);
  }
  if (!g) return;
  const { head, tag, ecartes, commits } = intervalle(root, version, non);
  const u = unreviewedCommits(g, commits, head);
  if (!u || (u.byLot.size === 0 && u.unjudged.length === 0)) return;
  const depuis = (tag ? `depuis ${tag}` : 'dans l\'histoire de HEAD (aucun tag vX.Y.Z publié)') + ecartesTexte(ecartes);
  if (u.unjudged.length) {
    throw new RafError(`${non} — des commits ${depuis} citent un lot d'un projet frère introuvable : ${u.unjudged.join(' ; ')} ; corriger le sujet (« type(L<n> <projet>): … ») ou relire ce lot dans son projet`);
  }
  const lots = [...u.byLot].map(([lot, cs]) => `${lot} (${cs.map((c) => c.sha.slice(0, 7)).join(', ')}${u.nonConforming.has(lot) ? ' ; relu non conforme' : ''})`);
  throw new RafError(`${non} — ${lots.length} lot${lots.length > 1 ? 's ont' : ' a'} des commits ${depuis} sans revue conforme (D-57) : ${lots.join(', ')} ; relire puis noter le verdict : ${[...u.gestures.values()].join(' ; ')}`);
}

const ecartesTexte = (ecartes: string[]): string => {
  if (!ecartes.length) return '';
  const s = ecartes.length > 1 ? 's' : '';
  return ` (${ecartes.join(', ')} écarté${s} : sur aucune branche distante, pas publié${s})`;
};

/**
 * HEAD, la borne et les commits de `<borne>..HEAD`. Une panne de git refuse (`non` en tête du message), jamais ne rend une liste vide : HEAD illisible
 * ne dit pas ce que la release publie (revue L1099, second avis), et `readCommits` rend [] sur une panne — le compte de rev-list et la liste lue
 * doivent s'accorder, même quand le compte a réussi.
 */
function intervalle(root: string, version: string, non: string): { head: string; tag: string | null; ecartes: string[]; commits: Commit[] } {
  const head = tryGit(root, ['rev-parse', '--verify', '-q', 'HEAD']);
  if (!head) throw new RafError(`${non} — HEAD ne se lit pas dans git, les revues des lots ne sont pas vérifiées`);
  const { tag, ecartes } = borne(root, `v${version}`);
  const range = tag ? `${tag}..${head}` : head;
  const lu = `l'intervalle ${range} ne se lit pas dans git, les revues des lots ne sont pas vérifiées`;
  const compte = tryGit(root, ['rev-list', '--count', range]);
  if (compte === null) throw new RafError(`${non} — ${lu}`);
  const commits = readCommits(root, { range: [range] });
  if (commits.length !== Number(compte)) throw new RafError(`${non} — ${lu} (${commits.length} commit(s) lus sur ${compte})`);
  return { head, tag, ecartes, commits };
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
