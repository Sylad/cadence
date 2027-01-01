/** L1307 : la reprise d'un run par la revue de sa branche (scripts/reponse-revue.mjs). */
interface RunARevoir { id: string; etat: string; worktree: string; repo?: string; branche?: string; session?: string; mode?: string; pieces?: string[]; pieces_octets?: Record<string, number | null>; doc_analyse?: string; fichier?: string; demande?: string; lot?: string; registre?: string; sans_integration?: boolean; contrat?: unknown }
export const CODE_REPRISE_IMPOSSIBLE: number;
export function cite(t: string): string;
export function lirePieces(mots: string[]): { pieces: string[]; reste: string[] };
export function transcriptDeSession(e: { worktree: string; session?: string }, env: Record<string, string | undefined>): string | null;
export function sessionAbsente(e: { worktree: string; session?: string }, env: Record<string, string | undefined>): boolean;
export function reprenable(e: { worktree: string; session?: string }, transcripts: Record<string, string | undefined> | null): boolean;
export function refusDisparu(e: RunARevoir, o: { texte: string; pieces?: string[]; transcripts?: Record<string, string | undefined> | null }): void;
export function copierPieces(e: RunARevoir, pieces: string[]): string[];
export function relierDocAnalyse(e: RunARevoir, out: (l: string) => void, doc?: string): void;
export function estRevue(e: { etat: string }, pieces: string[]): boolean;
export function texteDeReprise(e: RunARevoir, texte: string, copies: string[]): string;
