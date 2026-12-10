export const FICHIER_CONNAISSANCES: string;
export const JETONS_MAX_CONNAISSANCES: number;
export function jetonsEstimes(t: string): number;
export interface Connaissances { bloc: string; ligne: string; jetons: number }
export function connaissancesDuDepot(dossier: string): Connaissances;
export function connaissancesDuRun(e: { id: string; worktree: string; connaissances_jetons?: number }, out: (l: string) => void): string;
export function connaissancesDuBras(d: { connaissances?: boolean }, clone: string): string;
export function defPieges(d: object): { connaissances?: true };
