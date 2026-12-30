import type { SessionRun } from './regeneration.mjs';
/** Où chercher les skills et serveurs nommés : le worktree, le dépôt (clé `projects` de `.claude.json`), l'environnement, les plugins gardés ;
 * `commit` : celui dont part le run, où se lit le .mcp.json du projet (sans lui, l'arbre de travail). */
export interface OuChercher { worktree: string; depots?: string[]; env: NodeJS.ProcessEnv; plugins?: { dossier: string; prefixe: string }[]; commit?: string }
export const OUTILS_DE_BASE: string[];
export const OUTILS_AU_CHOIX: string[];
export const SKILLS_INTEGRES: string[];
export function verifierOutils(outils: string[]): string[];
export function skillsCoupables(worktree: string, env: NodeJS.ProcessEnv): string[];
export function coupesSkills(gardes: string[], worktree: string, env: NodeJS.ProcessEnv): Record<string, string>;
export function serveursConnus(ou: OuChercher): Record<string, unknown>;
export function serveursGardes(noms: string[], ou: OuChercher): Record<string, unknown>;
export function refuserInconnus(options: SessionRun, ou: OuChercher): void;
export function argsChargement(options: SessionRun, reglages: string, ou: OuChercher): string[];
