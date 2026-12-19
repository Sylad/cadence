export const CONSEIL: string;
export const EXCEPTIONS: Record<string, number>;
export function jugementsTempsReel(source: string, fichier?: string): { ligne: number; texte: string }[];
export function fichiersDeTest(racine: string): string[];
export function releve(racine: string, exceptions?: Record<string, number>): { comptes: Record<string, number>; refus: string[]; aBaisser: string[] };
