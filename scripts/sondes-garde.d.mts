// Déclaration de scripts/sondes-garde.mjs pour les tests TypeScript.
import type { Ecriture } from './sondes-interaction.mjs';
export interface Garde {
  ouvrirPasse(ecritures: Ecriture[]): void;
  fermerPasse(): { echecs: string[]; workers: Array<{ type: string; url: string }> };
  fermer(): void;
}
/** Ce qu'on envoie au navigateur : la méthode CDP, ses paramètres, la session (cible attachée). */
export type EnvoiCdp = (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<Record<string, unknown>>;
export function gardeSur(cdp: { envoyer: EnvoiCdp }): Garde & { evenement(m: { method: string; params: Record<string, unknown>; sessionId?: string }): void };
export const ARG_DEBOGAGE: string;
export const PRELUDE_WORKER: string;
export function gardeDe(navigateur: unknown): Garde | undefined;
export function armerGarde(navigateur: unknown, dossier: string): Promise<Garde>;
export function couperLesEcritures(contexte: unknown, ecritures: Ecriture[], notes?: { coupees?: Array<{ nom: string; fois: number }>; restes?: string[]; erreurs?: string[]; fenetres?: string[] }): Promise<void>;
export function surveillerFenetres(contexte: unknown, fenetres: string[]): { bilan(): Promise<void>; avantFermeture(page: unknown): Promise<void> };
export function lectureSeule(r: import('./sondes-interaction.mjs').Rapport): string[];
