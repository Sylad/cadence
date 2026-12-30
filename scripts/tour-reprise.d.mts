/** La réponse de `cadence moteur reprise` : code 0, tour venu ; 1, attendre ; autre (ou null), non jugé (`sortie` dit pourquoi). */
export interface ReponseTour { code: number | null; sortie: string }
export type DemandeTour = (id: string, depot: string) => ReponseTour;
export const PAS_TOUR_MS: number;
export function demanderTour(id: string, depot: string, bin?: string): ReponseTour;
export function attendreTour(id: string, depot: string, o: { out: (l: string) => void; attendre: (ms: number) => void; attendu: () => boolean; tour?: DemandeTour }): boolean;
