/**
 * Les jetons d'une session de cadence run (L820) : les quatre compteurs du `modelUsage` de son dernier result ; `revue`, la part comptée (entrée +
 * écriture du cache + sortie) des messages des agents de revue qu'elle a lancés.
 */
export interface Jetons { entree: number; ecriture_cache: number; lecture_cache: number; sortie: number; revue: number }
export function jetonsDuResult(modelUsage: Record<string, Record<string, number>> | undefined): Omit<Jetons, 'revue'>;
export function jetonsDeRevue(stdout: string): number;
export function jetonsDeSession(modelUsage: Record<string, Record<string, number>> | undefined, stdout: string): Jetons | undefined;
export function noterPasse(passe: { id_modele?: string; jetons?: Jetons }, id: string, jetons: Jetons | undefined): void;
