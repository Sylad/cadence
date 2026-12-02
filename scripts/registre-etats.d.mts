/** Le run tel que remettreEtats le lit (v2/src/run/run.ts, Etat) ; `etats_remis` reçoit la ligne du rapport. */
export interface RunRegistre { worktree: string; registre?: string; id: string; lot?: string; etats_remis?: string[] }
export function remettreEtats(e: RunRegistre, depuis: string, out: (l: string) => void): string | null;
