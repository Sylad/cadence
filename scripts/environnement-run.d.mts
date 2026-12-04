/** L1057 : un run refusé au lancement pour son environnement : aucune session, ni worktree ni branche. */
export interface AvecPerimeAuLancement { perime_au_lancement?: true; /** Revue L1057 r1 (m4) : cause et commande de chaque problème, lues par --liste. */ perime?: { probleme: string; remede: string }[] }
type Env = Record<string, string | undefined>;
export function perimeDuRun(e: AvecPerimeAuLancement & { id: string; worktree: string }, out: (l: string) => void, env?: Env): string | null;
export function perimeAuLancement(e: AvecPerimeAuLancement & { id: string; worktree: string; repo: string }, out: (l: string) => void, env?: Env): string | null;
export function refuserAuLancement<E extends { id: string }>(e: E, detail: string, o: { retirer: (e: E) => void; sauver: (e: E) => E; out: (l: string) => void }): E;
export function refusReponse<E extends AvecPerimeAuLancement & { id: string; worktree: string; etat: string; detail: string }>(e: E, o?: { out: (l: string) => void; texte: string; sauver: (e: E) => E }): void;
export function demarrerOuRefuser<E extends AvecPerimeAuLancement & { id: string; worktree: string; repo: string }>(e: E, o: { sauver: (e: E) => E; verrouiller: (e: E) => void; rendre: () => void; retirer: (e: E) => void; out: (l: string) => void }): E | null;
export function listePerimeAuLancement(e: AvecPerimeAuLancement & { etat: string }): string | null;
export function perimeALaReprise(e: AvecPerimeAuLancement & { id: string; worktree: string; etat: string }, out: (l: string) => void, texte: string, env?: Env): string | null;
export function lignesListePerime(e: AvecPerimeAuLancement & { etat: string }): string[];
