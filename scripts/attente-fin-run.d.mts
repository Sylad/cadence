/** L982 : ce que ce module lit et écrit d'un état de run (sous-ensemble de `Etat`, v2/src/run/run.ts). */
export interface EtatAttente { sous_taches?: string[]; attente_restee?: string }
export function sousTachesOuvertes(repo: string, lot: string, raf?: string): string[];
export function sousTachesTraitees(ouvertes: string[], demande: string, correctionRevue: boolean): string[];
export function sousTachesDuRun(a: { id: string; repo: string; lot?: string; demande: string; correctionRevue: boolean; raf?: string }): { champs: EtatAttente; lignes: string[] };
export function appliquerAttente(e: EtatAttente & { repo: string; etat: string }, raf?: string): string[];
export function noteAttente(e: EtatAttente & { repo: string }): string;
