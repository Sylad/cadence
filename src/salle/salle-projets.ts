// L1126 : l'échelle des projets. Les projets du dossier (ceux que lit le tour du lead), dans l'ordre priority: du cadence.yaml du dossier,
// chacun avec ses commits des 30 derniers jours et ses runs intégrés aujourd'hui.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { findLeadDir, findProjects, isProject, readDepth } from '../lead/lead.js';
import { priorityRank, readPriority } from '../lead/tirage.js';
import type { ProjetSalle, RunSalle } from './salle-types.js';

/** Le dossier des projets : celui du lead s'il porte priority: ou lead:, sinon le parent du dépôt courant (ou le dossier lui-même s'il n'est pas un projet). */
export function dossierDesProjets(racine: string): string {
  const lead = findLeadDir(racine);
  if (lead !== racine) return lead;
  return isProject(racine) ? dirname(racine) : racine;
}

/** Les projets du dossier, rangés par priority: puis par nom ; le dépôt courant y est toujours. */
export function projetsDuDossier(dossier: string, racine: string): string[] {
  let profondeur = 1, priorite: string[] = [];
  try { profondeur = readDepth(dossier); priorite = readPriority(dossier); } catch { /* un cadence.yaml mal formé : profondeur 1, sans ordre */ }
  const dirs = findProjects(dossier, profondeur);
  if (isProject(racine) && !dirs.includes(racine)) dirs.push(racine);
  return dirs.sort((a, b) => priorityRank(basename(a), priorite) - priorityRank(basename(b), priorite) || basename(a).localeCompare(basename(b)));
}

export function commits30(dir: string): Promise<number | null> {
  return new Promise((ok) => {
    execFile('git', ['-C', dir, 'rev-list', '--count', '--since=30.days', 'HEAD'], { timeout: 15_000 }, (err, out) => ok(err ? null : Number(String(out).trim())));
  });
}

const memeJour = (iso: string, maintenant: Date) => new Date(iso).toDateString() === maintenant.toDateString();

/** L'échelle : un projet par dossier, ses commits (null : git illisible) et ses runs intégrés aujourd'hui (toutes machines). */
export function echelle(dirs: string[], commits: Map<string, number | null>, runs: RunSalle[], maintenant: Date): ProjetSalle[] {
  return dirs.map((d, i) => {
    const nom = basename(d);
    const integres = runs.filter((r) => r.projet === nom && r.statut === 'fini' && !!r.integre && !!r.fin && memeJour(r.fin, maintenant)).length;
    return { nom, rang: i + 1, commits30: commits.get(d) ?? null, integresAujourdhui: integres };
  });
}

/** Le journal de `cadence deliver` (<dépôt>/.git/cadence/deliveries.log) d'un des projets existe-t-il : une livraison est connue (spec v3, « En prod »). */
export const journalDeLivraisons = (dirs: string[]): boolean => dirs.some((d) => existsSync(join(d, '.git', 'cadence', 'deliveries.log')));
