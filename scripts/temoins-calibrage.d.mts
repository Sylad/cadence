export type Temoin = 'vide' | 'reference';
export type SortieTemoin = { i: number; verdict: string; preuve: string };
/** Référence et base des témoins déjà résolues (sha), épinglées par le parent d'un passage en parallèle. */
export type Epingle = { reference?: string; baseTemoin?: string };
export type LignePassage = { sequence: string; run: string; solution?: string; base_temoin?: string };
/** Par séquence, ce contre quoi elle serait jugée maintenant : un texte (solution et base), `undefined` sans sortie, `null` illisible. */
export type Solutions = Record<string, string | undefined | null>;
export const LIBELLE_TEMOIN: Record<Temoin, string>;
export const ATTENDU_TEMOIN: Record<Temoin, 'oui' | 'non'>;
export function temoinsEnDefaut(temoins: Partial<Record<Temoin, SortieTemoin[]>> | undefined, n: number): Map<number, string>;
export function solutionDeReference(source: string, base: string, brut: unknown): { sha: string; base: string } | { refus: string };
export function referenceDeclaree(nSorties: number, source: string, base: string, brut: unknown, epingle?: Epingle): Epingle | { refus: string };
export function calibrage<S, T>(a: S[] | { liste: S[]; temoins?: T }, tirage: () => number): { sorties: S[]; temoins?: T; at: Record<'T' | 'U', Temoin> | null };
export const MAX_CAUSE: number;
export const causeEchec: (message: string) => string;
export const ligneDuPassage: (r: { sequence: string; run: string; reference?: string; base_temoin?: string }) => LignePassage;
export const solutionsCourantes: (racine: string, ids: string[], charger: (racine: string, id: string) => { reference?: string; baseTemoin?: string }) => Solutions;
export const memeSolution: (solutions: Solutions | undefined, l: { type?: string; sequence?: string; solution?: string; base_temoin?: string }) => boolean;
export const reprisPerimes: (repris: string[], encore: string[]) => string[];
export function codeFinal(cause: string | null, parties: { jouees: string[]; court: string; ids: string[] }, encore: () => string[], err: (l: string) => void): 0 | 1;
export const sansSolutions: <P extends { solutions?: Solutions }>(publie: P | undefined) => P | undefined;
export const dossierDuLancement: (taches: string) => string;
export const preuveLue: (p: string) => string;
