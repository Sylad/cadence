/** `dossier` et `ecarts` : un node_modules en retard sur son package-lock.json (le dossier, absolu, et le nombre d'écarts). */
export interface Perime { probleme: string; remede: string; dossier?: string; ecarts?: number }
/** L906 : un npm ci joué par la porte. */
export interface Remis { dossier: string; ecarts: number; ms: number }
export function remettreANiveau(o: { qui: string; racine: string; env?: Record<string, string | undefined>; node?: string | null; arbre?: string; out?: (ligne: string) => void;
  lancer?: (dossier: string, env: Record<string, string | undefined>) => { code: number; sortie: string }; par?: string; nodeDAbord?: boolean }): { problemes: Perime[]; remis: Remis[]; lignes: string[] };
export const JOUER_QUAND_MEME: string;
/** L906/t1 : le nom, dans le dossier, du node_modules mis de côté pendant le npm ci de la porte. */
export const MIS_DE_COTE: string;
export function ecartsLockfile(dossier: string): string[];
export function satisfait(version: string, plage: string): boolean | null;
export function nodeDuPath(env?: Record<string, string | undefined>): string | null;
/** `arbre` : le dossier que nomment les remises à niveau (l'arbre principal d'une copie jetable), `racine` par défaut. */
export function environnementPerime(racine: string, env?: Record<string, string | undefined>, node?: string | null, o?: { arbre?: string }): Perime[];
export function lignesPerime(qui: string, problemes: Perime[]): string[];
export function ignorerPerime(env?: Record<string, string | undefined>): boolean;
