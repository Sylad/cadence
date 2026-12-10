/** La commande de vérification par défaut (L922/t11). */
export const COMMANDE_CONNEXION: string;
export const GESTE_CONNEXION: string;
export function connexionEteinte(repo: string): boolean;
export type VerifierConnexion = typeof verifierConnexion;
export function verifierConnexion(o?: {
  cache?: string; maintenant?: number; commande?: string; lancer?: (commande: string) => { code: number; sortie: string };
}): { ok: true; note?: string } | { ok: false; raison: string };
export function refusReponseConnexion(e: { id: string; etat: string }): void;
export function listeConnexion(e: { id: string; connexion_au_lancement?: boolean }): string | null;
export function connexionPerdue(repo: string, a: { exec?: unknown; connexion?: VerifierConnexion; out: (l: string) => void }, env?: Record<string, string | undefined>): string | null;
/** L'état écrit porte `etat: 'connexion'` (L922/t11), hors du type EtatRun de run.ts : seuls --liste et --reponse le lisent, par ce module. */
export function refuserPourConnexion<E extends { id: string }>(e: E, raison: string, o: { sauver: (e: E) => E; retirer: (e: E) => void; out: (l: string) => void }): E;
