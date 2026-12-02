/** Le run tel que remettreEtats le lit (v2/src/run/run.ts, Etat) ; `demande` : le texte d'origine de l'entrée inscrite par --demande-humaine ; `base` : le commit de départ (l'id de cette entrée), `debut` : sa date ; `etats_remis` reçoit la ligne du rapport. */
export interface RunRegistre { worktree: string; registre?: string; id: string; lot?: string; demande?: string; base?: string; debut?: string; etats_remis?: string[] }
export function remettreEtats(e: RunRegistre, depuis: string, out: (l: string) => void): string | null;
