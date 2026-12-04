/** L1057 : un run refusé au lancement pour son environnement : aucune session, ni worktree ni branche. */
export interface AvecPerimeAuLancement { perime_au_lancement?: true }
type Env = Record<string, string | undefined>;
export function perimeDuRun(e: { id: string; worktree: string }, out: (l: string) => void, env?: Env): string | null;
export function perimeAuLancement(e: { id: string; worktree: string; repo: string }, out: (l: string) => void, env?: Env): string | null;
export function refuserAuLancement<E extends { id: string }>(e: E, detail: string, o: { retirer: (e: E) => void; sauver: (e: E) => E; out: (l: string) => void }): E;
export function refusReponse(e: AvecPerimeAuLancement & { id: string }): void;
export function listePerimeAuLancement(e: AvecPerimeAuLancement & { etat: string }): string | null;
