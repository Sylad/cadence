export type Statut = 'fonde' | 'sans-defaut' | 'preexistant';
export interface Constat {
  id: string;
  gravite: 'blocking' | 'major' | 'minor' | null;
  lieu: string | null;
  texte: string;
  verite: Statut | null;
  filtre: Statut | null;
}
export interface Revue {
  lot: string;
  projet: string | null;
  bras: 'temoin' | 'cadence';
  relecteur: string;
  rapport: string;
  coutUsd: number | null;
  dureeS: number | null;
  filtre: { modele: string; coutUsd: number | null; dureeS: number; reponse: string } | null;
  constats: Constat[];
}
export interface Releve {
  revues: Revue[];
}
export interface Chiffres {
  revues: number;
  constats: number;
  tranches: number;
  fondes: number;
  sansDefaut: number;
  preexistantsBloquants: number;
  precision: string;
  filtres: number;
  gardes: number;
  precisionFiltre: string;
  perdus: number;
  perdusGraves: number;
  coutRevuesUsd: number;
  coutFiltreUsd: number;
}
export const AGENT_FILTRE: string;
export const STATUTS: Statut[];
export const BRAS: string[];
export function extraireConstats(rapport: string): Constat[];
export function lireReleve(fichier: string): Releve;
export function ajouter(
  fichier: string,
  rapport: string,
  o: { lot?: string; relecteur?: string; bras?: string; projet?: string; cout?: string; duree?: string },
): string;
export function trancher(fichier: string, n: string | undefined, paires: string[]): string;
export function briefDuFiltre(depot: string, revue: Revue): string;
export function argsFiltre(brief: string, definition: object, modele: string): string[];
export function statutsDuFiltre(reponse: string, revue: Revue): string[];
export function filtrer(fichier: string, n: string | undefined, o: { depot?: string; modele?: string; aBlanc?: boolean }): string;
export function chiffres(revues: Revue[]): Chiffres;
export function resumer(releve: Releve): string;
export function main(argv: string[]): string;
