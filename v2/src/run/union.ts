// Les fichiers où chaque lot ajoute ses lignes à la fin (.cadence/carte.md, et ceux que le projet déclare sous `run.union` : RELEASE_NOTES.md seulement
// là) sont fusionnés par union au rebase de cadence run : deux lots qui y ajoutent chacun une ligne s'intègrent sans passe « résolution du conflit au
// rebase » (relevé sur un projet : 32 runs sur 273 avec une telle passe, 28 sur la carte, 12 sur RELEASE_NOTES.md).
// Choix : l'attribut `merge=union` est donné au seul git du run (`git -c core.attributesFile=<fichier>`), dans un fichier rangé dans le dossier git du
// worktree, retiré avec lui. Rien n'est écrit dans le dépôt du projet : un `.gitattributes` commité changerait aussi les fusions faites à la main et par
// d'autres outils (`CHANGELOG.md merge=union` dans le .gitattributes de cadence a déjà doublé des titres de section), et un fichier par lot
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

export const rebaseUnion = (wt: string, cible: string) => git(wt, ...argsUnion(wt), 'rebase', '-q', cible).status === 0; // L1149 (revue) : le rebase du worktree avec la fusion par union ; vrai s'il a abouti (sinon il reste en cours : à abandonner)
const enUnion = (wt: string, fichiers: string[]) => git(wt, ...argsUnion(wt), 'check-attr', 'merge', '--', ...fichiers).stdout.split('\n') // ceux que le git du run fusionne par union
  .filter((l) => l.endsWith(': merge: union')).map((l) => l.slice(0, -': merge: union'.length));

/** Les blocs en conflit d'une fusion à trois sans union (`git merge-file --diff3`) qui ont des lignes de la base : une ligne modifiée des deux côtés.
 * Deux ajouts au même endroit (le cas de l'union) n'ont aucune ligne de la base. */
const baseTouchee = (fusion: string) => [...fusion.matchAll(/^\|{7}[^\n]*\n([\s\S]*?)^={7}$/gm)].some((m) => m[1].trim() !== '');

/**
 * Avant le rebase sur `cible`, les fichiers fusionnés par union que la cible et le lot modifient tous deux sur une même ligne de la base ;
 * l'union y garde les deux versions sans conflit, la ligne du journal les dit à relire (comme un conflit résolu par la session).
 */
export function unionsARelire(wt: string, cible: string): string[] {
  const base = git(wt, 'merge-base', cible, 'HEAD').stdout.trim();
  if (!base) return [];
  const noms = (de: string, a: string) => git(wt, 'diff', '--name-only', de, a).stdout.split('\n').filter(Boolean);
  const lot = new Set(noms(base, 'HEAD')), communs = noms(base, cible).filter((f) => lot.has(f));
  if (!communs.length) return [];
  const dossierGit = git(wt, 'rev-parse', '--absolute-git-dir').stdout.trim();
  return enUnion(wt, communs).filter((f) => {
    const versions = [cible, base, 'HEAD'].map((rev, i) => {
      const r = git(wt, 'show', `${rev}:${f}`);
      const chemin = join(dossierGit, `cadence-union.${i}`);
      writeFileSync(chemin, r.status === 0 ? r.stdout : '');
      return chemin;
    });
    return baseTouchee(git(wt, 'merge-file', '-p', '--diff3', ...versions).stdout);
  });
}

/** L1149 (revue) : ces fichiers, changés par le lot et par l'avance de la cible jusqu'à `cible`, empêchent-ils le rebase sans porte complète ? Non quand chacun est fusionné par union (la carte, où chaque lot ajoute sa ligne : les trois lots rendus le 11-12) et qu'aucune ligne de la base n'est modifiée des deux côtés ; oui pour tout autre fichier commun ou pour une union à relire (le rebase à porte complète la dit). */
export const recouvrent = (wt: string, cible: string, f: string[]) => f.length > 0 && (enUnion(wt, f).length < f.length || unionsARelire(wt, cible).length > 0);
/** La ligne du journal et du détail de fin pour les fichiers de unionsARelire. */
export const ligneUnion = (cibleNom: string, sur: string, fichiers: string[]) => `fusion par union au rebase sur ${cibleNom} (${sur.slice(0, 7)}) : `
  + `une même ligne modifiée des deux côtés, les deux versions gardées sans conflit, fichiers : ${fichiers.join(', ')} — à relire (L970)`;
