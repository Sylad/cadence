import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { PorteConfig } from '../porte/porte-config.js';
import { copyDeps, copyIgnoredFiles, ignoredDeps, isCopiedDep } from '../porte/worktree.js';
import { noterDependances } from '../../scripts/copie-run.mjs';

/**
 * Les dépendances non suivies copiées dans la copie jetable : `porte.worktreeDeps` (celles absentes de l'arbre
 * principal sont dites), sinon les node_modules et le .venv ; puis les fichiers ignorés de `porte.worktreeFiles` (L789). `notes` : les lignes à
 * dire une fois l'environnement prêt (absents, fichiers copiés).
 */
export async function copyGateDeps(repo: string, dir: string, config: PorteConfig): Promise<{ copied: string[]; notes: string[] }> {
  let copied: string[];
  const notes: string[] = [];
  if (config.worktreeDeps) {
    const present = config.worktreeDeps.filter((n) => existsSync(join(repo, n)));
    copied = await copyDeps(repo, dir, present);
    const missing = config.worktreeDeps.filter((n) => !present.includes(n));
    if (missing.length) notes.push(`dépendances déclarées absentes de l'arbre principal, non copiées : ${missing.join(', ')}`);
  } else {
    // Seules les dépendances sont copiées ; les autres dossiers ignorés (données, .env) ne sont ni copiés ni reliés, sauf ceux que nomme
    // porte.worktreeFiles : un lien rendrait l'arbre principal à un test qui compare des chemins par realpath.
    copied = await copyDeps(repo, dir, ignoredDeps(repo).filter(isCopiedDep));
  }
  noterDependances(dir, copied); // L1377 : porte.gate.install les met de côté, quoi que déclare le cadence.yaml du sha (--config)
  if (config.worktreeFiles) notes.push(...await copyGateFiles(repo, dir, config.worktreeFiles));
  return { copied, notes };
}

/**
 * `porte.worktreeFiles` (L789) copiés dans la copie jetable, et ce qui ne l'a pas été : une ligne par cas. Un chemin absent de l'arbre principal est
 * dit avec sa conséquence probable (un test qui le lit sera rouge dans la copie), la porte joue quand même : elle dit son verdict, jamais un silence.
 * Un chemin refusé (lien qui sort du dépôt, destination hors de la copie ou introuvable) a sa ligne ⚠ et sa raison.
 */
async function copyGateFiles(repo: string, dir: string, names: string[]): Promise<string[]> {
  const { copied, missing, present, refused } = await copyIgnoredFiles(repo, dir, names);
  const lines: string[] = [];
  if (copied.length) lines.push(`fichiers ignorés copiés (porte.worktreeFiles) : ${copied.join(', ')}`);
  if (missing.length) lines.push(`⚠ porte.worktreeFiles : absent(s) de l'arbre principal ${repo}, non copié(s) : ${missing.join(', ')} — un test qui les lit sera rouge dans la copie`);
  if (present.length) lines.push(`porte.worktreeFiles : déjà présent(s) au sha (suivi(s)), non écrasé(s) : ${present.join(', ')}`);
  for (const r of refused) lines.push(`⚠ porte.worktreeFiles : ${r.name} refusé, rien copié : ${r.why} — un test qui le lit sera rouge dans la copie`);
  return lines;
}
