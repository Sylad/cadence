/** L1227 : tarifs en $ par million de jetons [entrée, sortie, lecture du cache]. */
export const TARIFS: Record<string, readonly [number, number, number]>;
export function tarifDe(modele: string | undefined): readonly [number, number, number] | undefined;
export function coutEstime(stdout: string, o?: { apresResult?: boolean }): { usd: number; inconnus: string[]; messages: number; result: boolean };
/** L1234 : les pièces du coût d'une passe ; `total` : total_cost_usd du dernier result, cumulé depuis le début de la session. */
export interface PasseCout { total: number | null; hors: number; avant: { usd: number; sur: boolean } }
export interface ReleveCout { total: number; estime: number }
export function coutDeSession(stdout: string, fin: { total_cost_usd?: number } | null): { cout: number; passe: PasseCout; estime?: { inconnus: string[] } };
export function coutDePasse(passe: PasseCout, releve: ReleveCout | undefined): { cout: number; releve: ReleveCout };
export function noterCoutDePasse(e: { cout_usd: number; cout_sessions?: Record<string, ReleveCout> }, passe: PasseCout, cle: string): number;
export function ligneCoutEstime(stdout: string): string | null;
