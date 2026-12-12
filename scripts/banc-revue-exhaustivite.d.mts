export interface Cas {
  id: string;
  lot: string;
  titre: string;
  message: string;
  sorte: 'chemin-voisin' | 'type-entree' | 'temoin';
  omission: { fichier: string; indice: string; description?: string } | null;
  dossier: string;
}
export interface Note {
  verdict: string;
  omissionVue: boolean | null;
  fauxSignalement: boolean | null;
}
export interface Resultat extends Partial<Note> {
  cas: string;
  sorte: string;
  bras: string;
  repetition: number;
  depot: string;
  dureeS: number;
  coutUsd: number | null;
  tours: number | null;
  echec?: string;
}
export const DOSSIER_CAS: string;
export const MARQUE: string;
export const BRAS: string[];
export function lireCas(dossier?: string): Cas[];
export function monterCas(cas: Cas, cible: string, fichiersBase?: Record<string, string>): string;
export function briefDeRevue(depot: string, cas: Cas): string;
export function definitionAgent(texte: string): { description: string; prompt: string; tools?: string[]; omitClaudeMd?: true };
export function textesDesBras(racine?: string, ref?: string): { avec: string; sans: string };
export function argsClaude(brief: string, definition: object, modele: string): string[];
export function verdictDe(rapport: string): string;
export function noter(cas: Cas, rapport: string): Note;
export function resumer(resultats: Resultat[]): string;
export function main(argv: string[]): string;
export function planDuCas(cas: Cas): string;
export function guillemets(s: string): string;
