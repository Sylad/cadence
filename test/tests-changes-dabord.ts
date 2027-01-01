// L1375 : sur GitHub, les fichiers de test changés depuis la dernière version passent en tête du projet « principal » (vécu : run 53119150830, trois
// fichiers du lot en cours rouges, sus après 43 min). Branché par vitest.config.ts quand CI vaut true ; ici, dans test/, et non à la racine : un lot
// « config: true » ne livre que des configs, des tests et de la documentation (docs/qualite.md).
import { relative } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { gitSpawnSync } from '../scripts/git-tampon.mjs';
import { stripGitRepoVars } from './git-env-hygiene.js';

/** Un appel de git dans `racine` : sa sortie, ou la cause de l'échec. */
export type Git = (racine: string, args: string[]) => { sortie: string } | { echec: string };

const gitReel: Git = (racine, args) => {
  const r = gitSpawnSync(args, { cwd: racine, encoding: 'utf8', timeout: 20_000, env: stripGitRepoVars(process.env) });
  if (r.status === 0) return { sortie: r.stdout };
  return { echec: r.error?.message ?? (r.stderr.trim().split('\n')[0] || `git ${args[0]} : code ${r.status}`) };
};

/** Les `test/*.test.ts` changés depuis `tag`, ou la raison de garder l'ordre ordinaire. */
export type Changes = { tag: string; fichiers: string[] } | { raison: string };

/**
 * `git diff --name-only <tag>..HEAD`, `tag` étant la dernière version AVANT HEAD : sur un run de tag, HEAD porte déjà le tag de la version qu'on
 * publie (`--no-contains HEAD` l'écarte), et un diff contre lui-même serait vide.
 */
export function testsChanges(racine: string, git: Git = gitReel): Changes {
  const tags = git(racine, ['tag', '--merged', 'HEAD', '--no-contains', 'HEAD', '--list', 'v*', '--sort=-v:refname']);
  if ('echec' in tags) return { raison: tags.echec };
  const tag = tags.sortie.split('\n').find((t) => /^v\d+\.\d+\.\d+$/.test(t));
  if (!tag) return { raison: 'aucun tag de version v<x.y.z> avant HEAD' };
  const diff = git(racine, ['diff', '--name-only', '-z', `${tag}..HEAD`]);
  if ('echec' in diff) return { raison: diff.echec };
  return { tag, fichiers: diff.sortie.split('\0').filter((f) => /^test\/[^/]+\.test\.ts$/.test(f)) };
}

/** L'ordre de vitest, les fichiers changés du projet « principal » remontés devant, sans en ajouter ni en retirer. */
export class TestsChangesDabord extends BaseSequencer {
  async sort(specs: TestSpecification[]): Promise<TestSpecification[]> {
    const ordinaire = await super.sort(specs);
    const { root } = this.ctx.config;
    const changes = testsChanges(root);
    // sur stderr : la sortie de `vitest list` et des reporters json reste lisible par une machine
    if ('raison' in changes) {
      console.warn(`[tests] ordre ordinaire, tests changés inconnus : ${changes.raison} (L1375)`);
      return ordinaire;
    }
    const fichiers = new Set(changes.fichiers);
    const enTete = (s: TestSpecification) => s.project.name === 'principal' && fichiers.has(relative(root, s.moduleId).split('\\').join('/'));
    const tete = ordinaire.filter(enTete);
    console.warn(`[tests] ${tete.length} fichier(s) changé(s) depuis ${changes.tag} joué(s) d'abord (L1375)`);
    return [...tete, ...ordinaire.filter((s) => !enTete(s))];
  }
}
