// L1126 : l'échelle des projets. Les projets du dossier (ceux que lit le tour du lead), dans l'ordre priority: du cadence.yaml du dossier,
// chacun avec ses commits des 30 derniers jours et ses runs intégrés aujourd'hui.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { findLeadDir, findProjects, isProject, readDepth } from '../lead/lead.js';
import { priorityRank, readPriority } from '../lead/tirage.js';
import type { ProjetSalle, RunSalle } from './salle-types.js';
import { GIT_MAX_BUFFER } from '../../scripts/git-tampon.mjs';

/** Le dossier des projets : celui du lead s'il porte priority: ou lead:, sinon le parent du dépôt courant (ou le dossier lui-même s'il n'est pas un projet). */
export function dossierDesProjets(racine: string): string {
  const lead = findLeadDir(racine);
  if (lead !== racine) return lead;
  return isProject(racine) ? dirname(racine) : racine;
}

/**
 * Les projets du dossier, rangés par priority: puis par nom ; le dépôt courant y est toujours. Au démarrage, un cadence.yaml mal formé vaut
 * profondeur 1, sans ordre ; à la relecture (`strict`, revue du 11-12 19 h 26), il lève : la salle garde la liste qu'elle a (salle-serveur.ts).
 */
export function projetsDuDossier(dossier: string, racine: string, strict = false): string[] {
  let profondeur = 1, priorite: string[] = [];
  try { profondeur = readDepth(dossier); priorite = readPriority(dossier); } catch (e) { if (strict) throw e; }
  const dirs = findProjects(dossier, profondeur);
  if (isProject(racine) && !dirs.includes(racine)) dirs.push(racine);
  return dirs.sort((a, b) => priorityRank(basename(a), priorite) - priorityRank(basename(b), priorite) || basename(a).localeCompare(basename(b)));
}

export function commits30(dir: string): Promise<number | null> {
  return new Promise((ok) => {
    execFile('git', ['-C', dir, 'rev-list', '--count', '--since=30.days', 'HEAD'], { timeout: 15_000, maxBuffer: GIT_MAX_BUFFER }, (err, out) => ok(err ? null : Number(String(out).trim())));
  });
}

const memeJour = (iso: string, maintenant: Date) => new Date(iso).toDateString() === maintenant.toDateString();

/** L'échelle : un projet par dossier, ses commits (null : git illisible) et ses runs intégrés aujourd'hui sur la branche principale (L1297, toutes machines). */
export function echelle(dirs: string[], commits: Map<string, number | null>, runs: RunSalle[], maintenant: Date): ProjetSalle[] {
  return dirs.map((d, i) => {
    const nom = basename(d);
    const integres = runs.filter((r) => r.projet === nom && r.statut === 'fini' && r.principale === true && !!r.fin && memeJour(r.fin, maintenant)).length;
    return { nom, rang: i + 1, commits30: commits.get(d) ?? null, integresAujourdhui: integres };
  });
}

/**
 * Le dossier git commun d'un dépôt, comme `git rev-parse --git-common-dir`, lu sans lancer git (relu toutes les 5 min pour chaque projet) :
 * `<dossier>/.git` quand c'est un dossier ; quand c'est un fichier « gitdir: <x> » (un worktree, un sous-module), le `commondir` de <x> s'il
 * en a un, sinon <x>. Rien quand le dossier n'est pas un dépôt.
 */
export function dossierGitCommun(dir: string): string | null {
  const point = join(dir, '.git');
  try {
    if (statSync(point).isDirectory()) return point;
    const lu = readFileSync(point, 'utf8').trim();
    if (!lu.startsWith('gitdir:')) return null;
    const chemin = lu.slice('gitdir:'.length).trim(), gitdir = isAbsolute(chemin) ? chemin : resolve(dir, chemin);
    try { return resolve(gitdir, readFileSync(join(gitdir, 'commondir'), 'utf8').trim()); } catch { return gitdir; }
  } catch {
    return null;
  }
}

/**
 * L1297 : `branche` est-elle la branche principale du dépôt `dir` (ou d'un de ses worktrees) ? Celle que nomme `refs/remotes/origin/HEAD` (posée par
 * clone), lue sans lancer git ; sans elle — dépôt sans distant, worktree retiré —, `main` ou `master`, comme upstreamIsDefaultBranch (src/git.ts).
 */
export function estPrincipale(dir: string, branche: string): boolean {
  const commun = dossierGitCommun(dir), prefixe = 'ref: refs/remotes/origin/';
  try {
    const tete = commun ? readFileSync(join(commun, 'refs', 'remotes', 'origin', 'HEAD'), 'utf8').trim() : '';
    if (tete.startsWith(prefixe)) return branche === tete.slice(prefixe.length);
  } catch { /* pas d'origin/HEAD : les noms usuels */ }
  return branche === 'main' || branche === 'master';
}

/**
 * Revue de L1126/t3 (mineur 7) : le journal de `cadence deliver` est dans le dossier git commun du dépôt (`<gitCommonDir>/cadence/deliveries.log`,
 * comme perf.ts) ; un projet dont `.git` est un fichier a aussi « En prod ». Une livraison est connue dès qu'un des projets en a un (spec v3).
 */
export const journalDeLivraisons = (dirs: string[]): boolean => dirs.some((d) => {
  const commun = dossierGitCommun(d);
  return !!commun && existsSync(join(commun, 'cadence', 'deliveries.log'));
});

/**
 * Les dossiers de travail (worktrees git) des projets, par nom : chacun mène au projet dont il est un worktree (revue de L1126/t3, majeur 1 :
 * un nom ne se rattache qu'à un projet exact ou au dépôt principal d'un worktree, jamais à un projet dont il commence par le nom). Lu dans
 * `<gitCommonDir>/worktrees/<nom>/gitdir` de chaque projet. Un dossier caché de cadence run (« .bb-cadence-L1126_t1 ») est aussi connu sans son
 * préfixe « .<machine>- », le nom qu'écrit le journal du moteur (« cadence-L1126_t1:L1126/t2 »).
 */
export function worktreesDesProjets(dirs: string[]): Map<string, string> {
  const noms = new Map<string, string>();
  for (const d of dirs) {
    for (const nom of worktreesDe(d)) for (const k of [nom, nom.replace(/^\.[^-]+-/, '')]) if (k && !noms.has(k)) noms.set(k, basename(d));
  }
  return noms;
}

/** Les noms des dossiers de travail d'un dépôt, lus dans `<gitCommonDir>/worktrees/<nom>/gitdir` (rien quand il n'en a pas). */
function worktreesDe(dir: string): string[] {
  const commun = dossierGitCommun(dir);
  if (!commun) return [];
  let entrees: string[] = [];
  try { entrees = readdirSync(join(commun, 'worktrees')); } catch { return []; }
  return entrees.flatMap((n) => {
    try { return [basename(dirname(readFileSync(join(commun, 'worktrees', n, 'gitdir'), 'utf8').trim()))]; } catch { return []; }
  });
}
