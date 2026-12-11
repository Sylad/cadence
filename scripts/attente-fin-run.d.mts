/** Ce que ce module lit et écrit d'un état de run (sous-ensemble de `Etat`, v2/src/run/run.ts). */
export interface EtatAttente { sous_taches?: string[]; attente_restee?: string; sous_taches_ouvertes?: string[]; sous_taches_non_lues?: string }
export function sousTachesOuvertes(repo: string, lot: string, raf?: string): string[];
export function lectureSousTaches(ouvertes: string[], texte: string): { faites: string[]; niees: string[] };
export function sousTachesCitees(ouvertes: string[], texte: string): string[];
export function sousTachesDuRun(a: { id: string; repo: string; lot?: string; demande: string; raf?: string }): { champs: EtatAttente; lignes: string[]; consigne: string };
export function sousTachesDesCommits(e: EtatAttente & { repo: string; worktree: string; lot?: string }, depuis: string, raf?: string): void;
export function appliquerAttente(e: EtatAttente & { repo: string; etat: string; lot?: string }, raf?: string): string[];
export function noteAttente(e: EtatAttente & { repo: string }): string;
