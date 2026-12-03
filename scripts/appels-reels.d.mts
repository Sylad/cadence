export interface Releve { appels: number; sessions: number; projets: number; dernier: string }
export type CommandeSimple = string[] & { entrees?: { texte: string; cite: boolean }[] };
export function commandesSimples(commande: string): CommandeSimple[];
export function commandeDe(segment: string): string | null;
export function commandesDe(commande: string): string[];
export function releverDossier(dossier: string): Record<string, Releve>;
export function rendre(releves: Record<string, Record<string, Releve>>): string;
export function main(args: string[], io?: { out: (l: string) => void; err: (l: string) => void }): number;
