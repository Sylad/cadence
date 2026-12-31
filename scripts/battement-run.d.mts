import type { Suivi } from './transcription-run.mjs';
/** L1224 : le battement du veilleur d'un run --fond et la note ⚠ de --liste (scripts/battement-run.mjs). */
interface EtatBattu { id?: string; repo: string; worktree: string; branche: string; cible: string; base: string; debut: string; journal?: string; etat?: string; session?: string;
  /** L1233 : les rebases que l'état note (leur `sur` est exclu du « dernier commit du run »). */
  conflits?: { sur?: string }[]; cible_avancee?: { sur?: string }[];
  /** L1274 : les étapes du run et ses portes (`fin` : l'heure ISO de leur fin, absente d'un état plus ancien). */
  etapes?: { nom: string; depuis?: string }[]; portes?: { ok: boolean; fin?: string }[] }
interface ProcAge { pid: number; ppid: number; comm: string; cmdline: string; age: number }
type GitLire = (cwd: string, args: string[]) => string | null;
type Commit = { lisible: false } | { lisible: true; aucun: true } | { lisible: true; court: string; quand: number; sujet: string };
export const BATTEMENT_MS: number;
export const SILENCE_MIN: number;
export function horodatageZone(d?: Date): string;
export function heureBattement(ligne: string): number | null;
export function dernierBattement(texte: string): number | null;
export function duree(ms: number): string;
export function dernierCommit(e: EtatBattu, git?: GitLire): Commit;
export function processusAges(): ProcAge[] | null;
export function texteCommande(cmdline: string): string;
export function commandesEnCours(pidRun: number, session: string, procs: ProcAge[]): ProcAge[];
export function ligneBattement(fichier: string, pidRun: number | undefined, o?: { maintenant?: Date; procs?: ProcAge[] | null; git?: GitLire;
  env?: NodeJS.ProcessEnv; memoire?: Map<string, Suivi> }): string;
export function battre(cwd: string, env: NodeJS.ProcessEnv, out: (l: string) => void, memoire?: Map<string, Suivi>): NodeJS.Timeout | null;
export function noteSilence(e: EtatBattu, vu: string, occupant: { pid: number } | null | undefined,
  o?: { maintenant?: number; seuilMin?: number; git?: GitLire; estDuFond?: (pid: number) => boolean | null; veilleurBat?: (pid: number) => boolean | null }): string;
