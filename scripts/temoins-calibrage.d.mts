export type Temoin = 'vide' | 'reference';
export type SortieTemoin = { i: number; verdict: string; preuve: string };
/** Référence et base des témoins déjà résolues (sha), épinglées par le parent d'un passage en parallèle. */
export type Epingle = { reference?: string; baseTemoin?: string };
export type LignePassage = { sequence: string; run: string; solution?: string };
export const LIBELLE_TEMOIN: Record<Temoin, string>;
export const ATTENDU_TEMOIN: Record<Temoin, 'oui' | 'non'>;
export function temoinsEnDefaut(temoins: Partial<Record<Temoin, SortieTemoin[]>> | undefined, n: number): Map<number, string>;
export function solutionDeReference(source: string, base: string, brut: unknown): { sha: string; base: string } | { refus: string };
export function referenceDeclaree(nSorties: number, source: string, base: string, brut: unknown, epingle?: Epingle): Epingle | { refus: string };
export function calibrage<S, T>(a: S[] | { liste: S[]; temoins?: T }, tirage: () => number): { sorties: S[]; temoins?: T; at: Record<'T' | 'U', Temoin> | null };
export const causeEchec: (message: string) => string;
export const ligneDuPassage: (r: { sequence: string; run: string; reference?: string }) => LignePassage;
export const solutionsCourantes: (racine: string, ids: string[], charger: (racine: string, id: string) => { reference?: string }) => Record<string, string | undefined>;
export const memeSolution: (solutions: Record<string, string | undefined> | undefined, l: { type?: string; sequence?: string; solution?: string }) => boolean;
export const preuveLue: (p: string) => string;
