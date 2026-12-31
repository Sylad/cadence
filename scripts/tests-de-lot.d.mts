export const LIGNE_TEST_DE_LOT: string;
export const LIGNE_TESTS_DE_LOT_INCONNUS: string;
type Depart = { touches(): string[]; existe(chemin: string): boolean };
export function planNatifLu(racine: string): { ids: string[]; inconnu?: string };
export function idsDuPlan(racine: string): string[];
export function lignesTestsDeLot(racine: string, ref: Depart): string[];
export function estLigneTestsDeLot(ligne: string): boolean;
export function testsDeLot(fichiers: readonly string[], ids: readonly string[]): { fichier: string; lot: string }[];
export function direTestsDeLot(out: (ligne: string) => void, racine: string, options: { mode: string; outil?: string | null }, ref: Depart | null | undefined): void;
