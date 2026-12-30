export const LIGNE_TEST_DE_LOT: string;
export function testsDeLot(fichiers: readonly string[], ids: readonly string[]): { fichier: string; lot: string }[];
export function direTestsDeLot(out: (ligne: string) => void, racine: string, options: { mode: string; outil?: string | null }, ref: { touches(): string[]; existe(chemin: string): boolean } | null | undefined): void;
