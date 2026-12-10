import type { VerifierConnexion } from './connexion-run.mjs';
/** Un run refusé au lancement pour son environnement : aucune session, ni worktree ni branche. */
export interface AvecPerimeAuLancement { perime_au_lancement?: true; /** Cause et commande de chaque problème, lues par --liste. */ perime?: { probleme: string; remede: string }[] }
type Env = Record<string, string | undefined>;
/** L963 : `{ rouge }` quand npm ci refuse le package-lock.json changé par le lot contre `e.cible` : une porte rouge du lot. */
export function perimeDuRun(e: AvecPerimeAuLancement & { id: string; worktree: string; cible?: string }, out: (l: string) => void, env?: Env): string | { rouge: string } | null;
/** L963 : avant la porte du run ; `r`, le refus du registre. `vieux` : environnement périmé ; `rouge` : porte rouge du lot (registre, verrou refusé par npm ci). */
export function environnementDuRun(e: AvecPerimeAuLancement & { id: string; worktree: string; cible?: string }, out: (l: string) => void, r: string | null, env?: Env): { vieux: string | null; rouge: string | null };
export function perimeAuLancement(e: AvecPerimeAuLancement & { id: string; worktree: string; repo: string }, out: (l: string) => void, env?: Env): string | null;
export function refuserAuLancement<E extends { id: string }>(e: E, detail: string, o: { retirer: (e: E) => void; sauver: (e: E) => E; out: (l: string) => void }): E;
export function refusReponse<E extends AvecPerimeAuLancement & { id: string; worktree: string; etat: string; detail: string }>(e: E, o?: { out: (l: string) => void; texte: string; sauver: (e: E) => E }): void;
/** L922/t11 : `o.a`, les arguments du run (exec, connexion, out) ; une connexion de Claude Code perdue rend le run en état « connexion ». */
export function demarrerOuRefuser<E extends AvecPerimeAuLancement & { id: string; worktree: string; repo: string; fichier: string }>(e: E, o: {
  sauver: (e: E) => E; verrouiller: (e: E) => void; rendre: () => void; retirer: (e: E) => void; out: (l: string) => void;
  a?: { exec?: unknown; connexion?: VerifierConnexion; out: (l: string) => void };
}): E | null;
export function listePerimeAuLancement(e: AvecPerimeAuLancement & { etat: string }): string | null;
export function perimeALaReprise(e: AvecPerimeAuLancement & { id: string; worktree: string; etat: string }, out: (l: string) => void, texte: string, env?: Env): string | null;
export function lignesListePerime(e: AvecPerimeAuLancement & { etat: string }): string[];
