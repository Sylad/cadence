export interface PorteRapide { command: string; dir: string; full: string[]; citeMax?: number }
export const CITE_MAX: number;
export function argShell(s: string): string;
/** L1244 : ce qu'un fichier touché a ajouté à la sélection ; `sans` : pourquoi ses `citants` (les tests qui citent son nom) ne sont pas joués. */
export interface Ajout { fichier: string; bornes: number; cite: number; sans?: string; citants?: number; sur?: number; repris?: string }
export function detail(touches: number, ajouts?: Ajout[]): string;
export const SCRIPT: string;
export function aucunTest(sortie: string): boolean;
export function motif(p: string): (f: string) => boolean;
export function ensemble(motifs: string[]): (f: string) => boolean;
export function commandeDerivee(test: unknown): string | null;
export function lirePorteRapide(run: unknown, orchestrate: unknown, fichier: string): PorteRapide | null;
export function selectionner(racine: string, depart: string, cfg: PorteRapide, yaml?: unknown): { fichiers: string[]; commande: string; ajouts?: Ajout[]; touches?: number; reprise?: string; ecartes?: number; sansTest?: boolean; retires?: string[]; motif?: undefined } | { motif: string; fichiers?: undefined; commande?: undefined; ajouts?: undefined; touches?: undefined; retires?: undefined };
export function choisir(racine: string, touches: string[], retires: string[], cfg: PorteRapide, yaml?: unknown): ReturnType<typeof selectionner>;
export function etapeTests(racine: string, depart: string, cfg: PorteRapide | null, yaml: unknown, complete: string[]): { commandes: string[]; ciblee: boolean; ligne?: string };
export const AVANCE: string;
export const RIEN_A_JOUER: string;
export function etapeApresAvance(racine: string, jugee: string, cfg: PorteRapide | null, yaml: unknown, complete: string[]): ReturnType<typeof etapeTests>;
export function jouer(liee: string, complete: string, io?: { out: (t: string) => void; err: (t: string) => void }, repli?: string, reprise?: string): number;
export function repliJoue(racine: string): boolean;
export function lirePorteJouee(commande: string): { liee: string; complete: string } | null;
export interface SuiviCible {
  rebase(worktree: string, cible: string, sur: string): true;
  cible<A extends unknown[]>(worktree: string, lire: (...args: A) => string, ...args: A): string;
  etape: typeof etapeTests;
  aJouer<E extends { worktree: string }>(cmds: string[], relire: (e: E, out: (l: string) => void, suivi: SuiviCible) => string[], e: E, out: (l: string) => void): string[];
}
export function suiviCible(): SuiviCible;
