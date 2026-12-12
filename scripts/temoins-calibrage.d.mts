export type Temoin = 'vide' | 'reference';
export type SortieTemoin = { i: number; verdict: string; preuve: string };
export const LIBELLE_TEMOIN: Record<Temoin, string>;
export const ATTENDU_TEMOIN: Record<Temoin, 'oui' | 'non'>;
export function temoinsEnDefaut(temoins: Partial<Record<Temoin, SortieTemoin[]>> | undefined, n: number): Map<number, string>;
export function solutionDeReference(source: string, base: string, brut: unknown): { sha: string } | { refus: string };
export function referenceDeclaree(nSorties: number, source: string, base: string, brut: unknown, epingle?: string): { reference?: string } | { refus: string };
