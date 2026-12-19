export const CONSEIL: string;
export const EXCEPTIONS: Record<string, string[]>;
export function jugementsTempsReel(source: string, fichier?: string): { ligne: number; texte: string }[];
export function fichiersDeTest(racine: string): string[];
export function releve(racine: string, exceptions?: Record<string, string[]>): { comptes: Record<string, string[]>; refus: string[]; aBaisser: string[] };
