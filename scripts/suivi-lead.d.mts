export const GENRES: [string, RegExp][];
export function genre(commande: string): string | null;
export function appelsDeLigne(ligne: string): { quand: number; commande: string }[];
export function transcripts(chemins: string[]): string[];
export interface Mesure { debut: string | null; fin: string | null; heures: number; compte: Record<string, number>; total: number; parHeure: Record<string, number | null> }
export function mesurer(lignes: string[], bornes?: { depuis?: number; jusqu?: number }): Mesure;
export function rendre(m: Mesure): string;
