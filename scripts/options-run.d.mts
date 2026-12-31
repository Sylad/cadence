export function optionsLancement(a: string[]): { pieces: string[]; mots: string[]; registres: string[]; taille: string | undefined; lot: string | undefined; avec: string | undefined;
  choix: string | undefined; sansPorte: boolean; complet: boolean; relire: boolean; sansIntegration: boolean };
export function refusSansIntegration(a: string[]): string | null;
export function refusAvec(a: string[]): string | null;
export const AIDE_SANS_INTEGRATION: string;
export function refusLancement(a: string[], mots: string[], aide: string): string | null;
export const AIDE_BRIEF: string;
export function titreDemande(demande: string | undefined): string;
