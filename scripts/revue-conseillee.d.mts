export const LIGNES_DEFAUT: number;
export interface RevueReglage { smallLines: number; fullPaths: string[] }
export interface RevueConseillee { modele: 'sonnet' | 'opus'; raison: string; lignes: number; visible: boolean; sensibles: string[] }
export interface LigneDuDiff { fichier: string; avant?: string; lignes: number }
export function lireRevue(valeur: unknown, fichier: string): RevueReglage;
export function diffNet(repo: string, commits: string[]): LigneDuDiff[] | null;
export function revueConseillee(repo: string, o: { commits: string[]; visible: boolean; plan?: (f: string) => boolean }): RevueConseillee | null;
export function ligneRevue(c: RevueConseillee): string;
