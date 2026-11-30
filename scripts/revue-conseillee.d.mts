export const LIGNES_DEFAUT: number;
export interface RevueReglage { smallLines: number; fullPaths: string[] }
export interface RevueConseillee { modele: 'sonnet' | 'opus'; raison: string; lignes: number; visible: boolean; sensibles: string[] }
export function lireRevue(valeur: unknown, fichier: string): RevueReglage;
export function exclusDuCompte(repo: string): (f: string) => boolean;
export function lignesParFichier(repo: string, commits: string[]): Map<string, number> | null;
export function revueConseillee(repo: string, o: { lot?: string; commits: string[]; visible?: boolean }): RevueConseillee | null;
export function ligneRevue(c: RevueConseillee): string;
export function revueDuRun(worktree: string, depuis: string, o?: { lot?: string; visible?: boolean }): string[];
