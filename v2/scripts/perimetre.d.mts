/** L1090 : consigne de périmètre d'un bras du banc et taille du diff de chaque bras (perimetre.mjs). */
export const CONSIGNE_PERIMETRE: string;
export function consignePerimetre(d: { perimetre?: boolean }): string;
export function defPerimetre(nom: string, y: object): { perimetre?: true };
export function apresLaDemande(d: { connaissances?: boolean; perimetre?: boolean; agents_lecture?: boolean }, clone: string): string;
export function essais(nom: string, y: object): { connaissances?: true; perimetre?: true; agents_lecture?: true };
export function modelesDesBras(racine: string, charger: (racine: string) => Record<string, { nom: string; modele: string }>): { modeles: Record<string, string>; refus: string[] };
export interface TailleDiff { head: string; fichiers: number; ajoutees: number; retirees: number; binaires: number }
export function teteDe(clone: string): string;
export function tailleDiff(clone: string, base: string | undefined): TailleDiff | { erreur: string };
/** `hors` : cause propre à l'étape d'une séquence (suite d'un échec, suite ou mesure en erreur), qui la sort du total. */
export interface MesureDiff { echec: string | null; diff?: TailleDiff | { erreur: string }; hors?: string }
export function pairesEtapes(etapes: Record<string, { k: number; mesure: MesureDiff; suite_en_erreur?: string | null; mesure_en_erreur?: string | null }[]>, ref: string, cand: string): { libelle: string; ref?: MesureDiff; cand?: MesureDiff }[];
export function lignesTailleDiff(paires: { libelle: string; ref?: MesureDiff; cand?: MesureDiff }[], ref: string, cand: string): string[];
