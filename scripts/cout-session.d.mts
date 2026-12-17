/** L1227 : tarifs en $ par million de jetons [entrée, sortie, lecture du cache]. */
export const TARIFS: Record<string, readonly [number, number, number]>;
export function tarifDe(modele: string | undefined): readonly [number, number, number] | undefined;
export function coutEstime(stdout: string, o?: { apresResult?: boolean }): { usd: number; inconnus: string[]; messages: number; result: boolean };
export function coutDeSession(stdout: string, fin: { total_cost_usd?: number } | null): { cout: number; estime?: { inconnus: string[] } };
export function ligneCoutEstime(stdout: string): string | null;
