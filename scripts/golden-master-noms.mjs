// Les noms qu'un dépôt donne à ses objets, pour le golden master : commits étiquetés et objets connus, que normaliser remplace. Utilisé par
// scripts/golden-master.mjs, qui réexporte etiquettesCommits et objetsDuDepot.
import { gitSync } from './git-tampon.mjs';

const git = (cwd, env, ...args) => gitSync(['-c', 'core.quotePath=false', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Les commits du dépôt (refs et reflog), chacun étiqueté `<commit N>` par sa génération (1 + celle de son parent le plus haut) ; des commits de même
 * génération sont départagés par leur sujet (`<commit N.2>`…). L'étiquette ne dépend ni des dates ni du contenu : elle survit à un changement de la
 * fixture, mais un sha qui nomme un autre commit change d'étiquette. Rend [[sha, étiquette]], par génération.
 */
export function etiquettesCommits(projet, env = process.env) {
  let journal;
  try {
    journal = git(projet, env, 'log', '--all', '--reflog', '--format=%H%x09%P%x09%s');
  } catch {
    return [];
  }
  const commits = new Map(journal.split('\n').filter(Boolean).map((l) => {
    const [sha, parents, ...sujet] = l.split('\t');
    return [sha, { parents: parents.split(' ').filter(Boolean), sujet: sujet.join('\t') }];
  }));
  const generations = new Map();
  const generation = (sha) => {
    if (!generations.has(sha)) generations.set(sha, 1 + Math.max(0, ...(commits.get(sha)?.parents ?? []).filter((p) => commits.has(p)).map(generation)));
    return generations.get(sha);
  };
  const tries = [...commits.keys()].sort((a, b) => generation(a) - generation(b)
    || commits.get(a).sujet.localeCompare(commits.get(b).sujet) || a.localeCompare(b));
  return tries.map((sha, i) => {
    const g = generation(sha);
    const rang = tries.slice(0, i).filter((s) => generation(s) === g).length;
    return [sha, `<commit ${g}${rang > 0 ? `.${rang + 1}` : ''}>`];
  });
}

/** Les objets du dépôt (commits, arbres, blobs, tags, atteignables ou non) : sha entiers, les seuls que normaliser masque. */
export function objetsDuDepot(projet, env = process.env) {
  try {
    return git(projet, env, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** Ce que normaliser remplace d'un dépôt : ses commits étiquetés et ses objets. */
export const nomsDuDepot = (projet, env) => ({ commits: etiquettesCommits(projet, env), objets: objetsDuDepot(projet, env) });
