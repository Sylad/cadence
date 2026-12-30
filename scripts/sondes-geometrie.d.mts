// Déclaration de scripts/sondes-geometrie.mjs (L1252) pour les tests TypeScript.
export type Cote = 'haut' | 'droite' | 'bas' | 'gauche';
export interface Bande { cote: Cote; sorte: 'bordure' | 'outline' | 'anneau'; epaisseur: number; x1: number; y1: number; x2: number; y2: number }
export interface Boite { x1: number; y1: number; x2: number; y2: number }
/** [x, y, largeur, hauteur], arrondis au dixième de px. */
export type BoiteLue = [number, number, number, number];
export interface Chevauchement { a: string; boiteA: BoiteLue; b: string; boiteB: BoiteLue; largeur: number; hauteur: number }
export interface Traversee {
  contour: string; boiteContour: BoiteLue; quoi: 'icône' | 'contrôle'; cible: string; boiteCible: BoiteLue;
  longueur: number; epaisseur: number; cote: Cote; sorte: Bande['sorte'];
}
export interface Groupe { groupe: string; boite: BoiteLue; ecart: number; proche: string; membres: number }
export interface Geometrie {
  nonMesure?: string; controles?: number; icones?: number; nChevauchements?: number; nTraversees?: number; nGroupes?: number;
  chevauchements?: Chevauchement[]; traversees?: Traversee[]; groupes?: Groupe[];
  /** --captures : la page entière quand la géométrie a des constats. */
  capture?: string;
}
export interface ConstatGeometrie { ou: string; type: 'chevauchement' | 'contour'; valeur: number; texte: string }
export const pures: {
  sgAlpha(c: string): number;
  sgAnneaux(bs: string): Array<{ x: number; y: number; flou: number; etendue: number; inset: boolean; alpha: number }>;
  sgBandes(b: Boite, st: Record<string, string>): Bande[];
  sgBandesEnLigne(rects: Boite[], st: Record<string, string>): Array<Bande & { frag: number }>;
  sgEmpilees(a: Boite, b: Boite): boolean;
  sgCroise(bande: Bande, r: Boite, seuil: number): { longueur: number; epaisseur: number } | null;
  sgEcart(bande: Bande, r: Boite): number;
};
/** Les constantes et fonctions qui tiennent une saisie hors du rapport, à recopier dans une page. */
export const SOURCE_SAISIES: string;
export function scriptGeometrie(seuil: number): string;
export function mesurerGeometrie(page: unknown, seuil: number): Promise<Geometrie>;
export function constatsGeometrie(g: Geometrie | undefined): ConstatGeometrie[];
export function ecrireCapture(dossier: string, base: string, octets: Uint8Array): string;
export function lignesGeometrie(g: Geometrie | undefined): string[];
