export function option(args: string[], nom: string): string | undefined;
export function sans(args: string[], noms: string[]): string[];
export function casSousLeSeuil(agregat: { suite?: { threshold?: number }; cases: { name: string; aggregates: { score: number } }[] }): { name: string; score: number }[];
export function argsDuRejeu(args: string[], cas: string, dossier: string, plafond?: number): string[];
export interface Rejoue {
  name: string; premier: number | null; rejeu: number | null; raison?: string; passe: boolean; nonJuge?: string;
  premierIncomplet?: string; rejeuIncomplet?: string; tenu?: 'premier';
}
export const CODE_NON_JUGEE: number;
export interface Jugement { etat: 'vert' | 'rouge' | 'non-jugee'; cause?: string | null; score: number | null; taux: number | null; incomplet?: string | null; suite?: string | null }
export function lireAgregat(dir: string): { cases: { name: string }[] } | null;
export function mesureDuCas(agregat: unknown, nom: string): { total: number; sains: number; erreurs: number } | null;
export function jugerPassage(agregat: unknown, nom: string, echec?: boolean): Jugement;
export function combiner(premier: Jugement, rejeu: Jugement | null): Jugement;
export function rapportRejeu(seuil: number, rejoues: Rejoue[]): string;
export function evalAvecRejeu(
  argv: string[],
  opts?: { run?: (cmd: string, args: string[]) => number; maintenant?: Date; log?: (s: string) => void },
): number;
export function avecSeparateur(cmd: string, args: string[]): string[];
export function plafondDe(cmd: string, args: string[], racine?: string): number | undefined;
