interface Clos { date: string; abandon?: string; archives?: string[] }
interface ClosListe extends Clos { cible: string; integre?: boolean; restes?: string[]; force?: true }
interface Jugement { vu: string; p: { pid: number } | null | undefined; reprend: boolean; surCible: boolean; abandon?: string; raf?: string }
export const USAGE_CLORE: string;
export function lireClore(a: readonly string[]): { id: string; abandon?: string } | null;
export function jugerCloture(e: { id: string; repo: string; lot?: string }, j: Jugement): { raison: string; refus: string | null };
export function ditAbandon(raison: string, abandon?: string): string;
export function listeClos(e: { etat: string; cible: string; clos: ClosListe }): string;
export function quotaAttendu<Q>(e: { etat: string; clos?: object; quota?: Q }): Q | null;
export function refusReponseClos(id: string, clos: Clos, lancee?: string): string;
