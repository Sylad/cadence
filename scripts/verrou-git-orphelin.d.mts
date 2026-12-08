export const AGE_VERROU_ORPHELIN_MS: number;
export function gitsVivants(repo: string, gitDir: string, proc?: string, soi?: string): number[];
export function verrouNomme(stderr: string): string | null;
export function pourquoiPasOrphelin(lock: string, repo: string, maintenant?: number, proc?: string): string | null;
/** Ce que reessayerSurVerrou lit d'une commande git jouée (un SpawnSyncReturns<string>). */
interface Joue { status: number | null; stderr: unknown }
export interface OptionsReessai {
  cwd: string; commande: string; out: (l: string) => void; attendre: (ms: number) => void; essais: number; pause: number; motif: RegExp; id?: string;
}
export function reessayerSurVerrou<R extends Joue>(jouer: () => R, o: OptionsReessai): R;
