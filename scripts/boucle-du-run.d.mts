/** L947 (D-47) : les règles de la boucle de cadence run (revue en session, correction, verdicts, livraison, QA). */
export interface PasseBoucle { n: number; debut: string; sha_avant: string; en_cours?: true; rendu?: boolean; revue?: string; ux?: string; ecarts?: number;
  corriges?: number; commits?: number; duree_s?: number; /** revue L947 (m1) : git n'a pas remis la tête jugée, la raison */ tete_refusee?: string }
export interface Boucle { debut: string; cout_debut: number; passes: PasseBoucle[]; fin?: string; duree_s?: number; cout_usd?: number; revue?: string; ux?: string;
  arret?: string; verdicts?: string[]; livraison?: { ok: boolean; detail: string; duree_s: number }; qa?: { verdict: string; defauts: number | null } | { non_jouee: string } }
export const AGENTS_BOUCLE: string[];
export function fichierRevue(worktree: string): string;
export function fichierQa(worktree: string): string;
export function nonConforme(v: string | undefined): boolean;
export function conforme(v: string | undefined): boolean;
export function consigneRevue(o: { lot: string; worktree: string; base: string; visible: boolean; n: number; max: number; fini: string }): string;
export function lireVerdictRevue(worktree: string): { rendu: boolean; revue?: string; ux?: string; ecarts?: number; corriges?: number };
export function passeConforme(p: PasseBoucle, visible: boolean): boolean;
export function suiteBoucle(p: PasseBoucle, max: number, visible: boolean): { fini: boolean; arret?: string };
export function verdictPose(v: string | undefined, o: { id: string; n: number; max: number; arret?: string }): string | undefined;
export function urlQa(cfg: unknown): string | undefined;
export function consigneQa(o: { lot: string; repo: string; worktree: string; url: string; fini: string }): string;
export function lireQa(worktree: string): { verdict: string; defauts: number | null } | null;
export function ligneBoucle(b: Boucle | undefined): string;
export function ligneLivraison(b: Boucle): string;
export const SANS_VERDICT: RegExp;
export function raisonPush(sortie: string): string;
type Jouee = { ok: boolean; sortie: string };
export function pousser(jouer: (cmd: string, args: string[], cwd: string, delai: number) => Jouee, cadence: string, repo: string, cible: string, out: (l: string) => void): Jouee & { detail?: string };
