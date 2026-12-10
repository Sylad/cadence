export type Statut = 'fonde' | 'sans-defaut' | 'preexistant';
export interface Constat {
  id: string;
  gravite: 'blocking' | 'major' | 'minor' | null;
  lieu: string | null;
  texte: string;
  verite: Statut | null;
  filtre: Statut | null;
  /** Statut du bras de comparaison de L1010 (filtre avec les CLAUDE.md), absent tant qu'il n'a pas tourné. */
  filtreAvecClaudeMd?: Statut | null;
}
export interface SessionFiltre {
  modele: string;
  /** La session avait les CLAUDE.md ; absent (avant L1010) : elle les avait. */
  claudeMd?: boolean;
  coutUsd: number | null;
  dureeS: number;
  reponse: string;
}
export interface Revue {
  lot: string;
  projet: string | null;
  bras: 'temoin' | 'cadence';
  relecteur: string;
  rapport: string;
  coutUsd: number | null;
  dureeS: number | null;
  filtre: SessionFiltre | null;
  filtreAvecClaudeMd?: SessionFiltre | null;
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
export interface BrasFiltre {
  gardes: number;
  precision: string;
  perdus: number;
  perdusGraves: number;
  coutUsd: number;
}
export interface ComparaisonClaudeMd {
  revues: number;
  constats: number;
  fondes: number;
  sans: BrasFiltre;
  avec: BrasFiltre;
  desaccords: number;
}
export const AGENT_FILTRE: string;
export const SANS_CLAUDE_MD: string[];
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
export function argsFiltre(brief: string, definition: { omitClaudeMd?: true } & object, modele: string, avecClaudeMd?: boolean): string[];
export function statutsDuFiltre(reponse: string, revue: Revue): string[];
export function filtrer(fichier: string, n: string | undefined, o: { depot?: string; modele?: string; aBlanc?: boolean; avecClaudeMd?: boolean }): string;
export function chiffres(revues: Revue[]): Chiffres;
export function comparerClaudeMd(revues: Revue[]): ComparaisonClaudeMd;
export function resumer(releve: Releve): string;
export function main(argv: string[]): string;
