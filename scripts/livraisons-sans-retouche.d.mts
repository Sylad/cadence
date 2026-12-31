export interface Commit { sha: string; t: number; date: string; sujet: string; fichiers: string[] }
export interface LotDuPlan { id: string; status?: string; title?: string; goal?: string; after?: string[]; notes?: { text?: string }[]; review?: { verdict?: string } }
export interface EtatRun { repo: string; depot?: string; lot: string; mode?: string; etat?: string; debut?: string; id?: string }
export interface Ligne {
  projet: string; lot: string; mode: string; integre: string; commits: number; zone: number; correctifs: number; lots_suite: number;
  commits_suite: number; fix_lignes: number; revues_non_conformes: number; fenetre_complete: boolean; sans_retouche: boolean; retouches: string; suites: string;
}
export interface Groupe { projet: string; mode: string; lots: number; sans: number; enCours: number; correctifs: number; suites: number; fixLignes: number; taux: number | null }
export const JOURS: number;
export const MEME_INTEGRATION_MS: number;
export const PART_COMMUNE: number;
export const COLONNES: string[];
export const RE_NON_CONFORME: RegExp;
export function estSuivi(f: string): boolean;
export function typeDuSujet(sujet: string): string;
export function estCorrectif(sujet: string): boolean;
export function lotsDuSujet(sujet: string, prefixe?: string): string[];
export function cite(texte: unknown, id: string): boolean;
export function lireCommits(repo: string): Commit[];
export function analyserLog(sortie: string): Commit[];
export function plagesModifiees(diff: string): Map<string, [number, number][]>;
export function originesGit(repo: string): (sha: string) => Set<string>;
export function lirePlan(repo: string, fichier?: string): { projet: string; prefixe: string; lots: LotDuPlan[] };
export function lireRuns(dossier: string | undefined, repo: string): EtatRun[];
export function modeDuLot(lot: LotDuPlan, runs: EtatRun[]): string;
export function fichiersCommuns(commits: Commit[], part?: number): Set<string>;
export function mesurer(a: {
  projet: string; prefixe: string; lots: LotDuPlan[]; commits: Commit[]; origines: (sha: string) => Set<string>; runs?: EtatRun[];
  jours?: number; maintenant?: number; depuis?: number; jusqua?: number;
}): Ligne[];
export function enCsv(lignes: Ligne[]): string;
export function resumer(lignes: Ligne[]): Groupe[];
export function texteResume(resume: Groupe[], jours?: number): string;
export function principal(argv: string[], ecrire?: (s: string) => void): number;
