export interface DerivesDuPlan { plan: string; commit: string; commandes: { cle: string; commande: string }[]; fichiers: string[] }
export const DELAI_REGENERATION_MS: number;
export function cheminDuDepot(f: string): string;
export function horsDuDepot(rel: string): boolean;
export function cheminsDuDepot(valeur: unknown): string[];
export function lireDerives(p: unknown): { produits: string[]; generes: string[]; commandes: { cle: string; commande: string }[] };
export function derivesDuPlan(repo: string): DerivesDuPlan;
export function estDerive(d: DerivesDuPlan, f: string): boolean;
export function motifEchec(stderr: string | null | undefined, stdout: string | null | undefined): string;
export function causeEchec(r: { error?: Error; status: number | null; signal: string | null }, delaiMs: number): string;
export function rejouer(repo: string, commande: string): string | null;
