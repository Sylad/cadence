// L970 (D-51) : les fichiers où chaque lot ajoute ses lignes à la fin (.cadence/carte.md, RELEASE_NOTES.md, et ceux que le projet déclare sous `run.union`)
// sont fusionnés par union au rebase de cadence run : deux lots qui y ajoutent chacun une ligne s'intègrent sans passe « résolution du conflit au rebase »
// (relevé du compte pro, revue D-30 du 30-11 : 32 runs sur 273 avec une telle passe, 28 sur la carte, 12 sur RELEASE_NOTES.md).
// Choix : l'attribut `merge=union` est donné au seul git du run (`git -c core.attributesFile=<fichier>`), dans un fichier rangé dans le dossier git du
// worktree, retiré avec lui. Rien n'est écrit dans le dépôt du projet : un `.gitattributes` commité changerait aussi les fusions faites à la main et par
// d'autres outils (le 03-11, `CHANGELOG.md merge=union` dans le .gitattributes de cadence a doublé des titres de section, L568), et un fichier par lot
// assemblé ensuite changerait le format de fichiers que les projets lisent déjà (la carte, les notes de version). Le .gitattributes du projet garde le dernier
// mot (git le lit après core.attributesFile) ; le fichier d'attributs global de l'utilisateur est recopié en tête, -c le remplaçant pour la commande.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { lireUnion } from '../../../scripts/regeneration.mjs';

const git = (cwd: string, ...a: string[]) => spawnSync('git', a, { cwd, encoding: 'utf8' });

/** Les motifs fusionnés par union : ceux de tous les projets, puis `run.union` du cadence.yaml du worktree. Une clé mal formée est dite par la
 * régénération (même lecture, scripts/regeneration.mjs) : ici, les motifs de tous les projets restent. */
export function fichiersUnion(wt: string): string[] {
  const f = join(wt, 'cadence.yaml');
  try {
    return lireUnion(existsSync(f) ? (parse(readFileSync(f, 'utf8')) as { run?: unknown } | null)?.run : undefined, 'cadence.yaml');
  } catch {
    return lireUnion(undefined, 'cadence.yaml');
  }
}

/** Le fichier d'attributs que git lit sans `-c` : core.attributesFile, sinon $XDG_CONFIG_HOME/git/attributes (~/.config/git/attributes). */
function attributsDeLUtilisateur(wt: string): string {
  const declare = git(wt, 'config', '--path', '--get', 'core.attributesFile').stdout.trim();
  const f = declare ? resolve(wt, declare) : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'git', 'attributes');
  try { return existsSync(f) ? readFileSync(f, 'utf8') : ''; } catch { return ''; }
}

/** Écrit le fichier d'attributs du run dans le dossier git du worktree et rend son chemin. */
export function attributsUnion(wt: string): string {
  const chemin = join(git(wt, 'rev-parse', '--absolute-git-dir').stdout.trim(), 'cadence-union.attributes');
  const avant = attributsDeLUtilisateur(wt);
  const lignes = fichiersUnion(wt).map((m) => `${m} merge=union`);
  writeFileSync(chemin, `${avant}${avant && !avant.endsWith('\n') ? '\n' : ''}# cadence run (L970) : fichiers où chaque lot ajoute ses lignes à la fin\n${lignes.join('\n')}\n`);
  return chemin;
}

/** Les options de git qui fusionnent ces fichiers par union, à placer avant la sous-commande (`git ...argsUnion(wt) rebase …`). */
export const argsUnion = (wt: string) => ['-c', `core.attributesFile=${attributsUnion(wt)}`];
