export const CAUSES: Record<string, string>;
export interface PasseDePorte { cle: string; repo: string; lot: string; correction: { commits?: number; message?: string } }
export function passesDesEtats(etats: unknown[]): PasseDePorte[];
export function commitLu(p: PasseDePorte, present?: (repo: string, sha: string) => boolean): 'oui' | 'non' | '?';
export interface Classe { cause: string; commit: 'code' | 'hors-code' | 'vide' | 'aucun'; aussi?: string; note?: string }
export interface Compte {
  passes: number;
  parCause: Record<string, { passes: number; sansCommit: number; exemples: string[] }>;
  parIssue: Record<string, number>;
  ecarts: string[];
  aClasser: string[];
}
export function compter(passes: PasseDePorte[], classement: Record<string, Classe>, present?: (repo: string, sha: string) => boolean): Compte;
export function rendre(r: Compte): string;
export function dossierParDefaut(ici: string): string;
