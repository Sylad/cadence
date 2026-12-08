export interface Maquette { etat: 'demandee' | 'soumise' | 'repondue'; dossier: string; demandee: string; soumissions?: string[]; reponses?: string[] }
export const LARGEURS: number[];
export const PIECES_MAQUETTE: string[];
export function dossierMaquette(worktree: string): string;
export function lotEcranNeuf(repo: string, lot: string | undefined): boolean;
export function etapeMaquette(repo: string, lot: string | undefined, sansMaquette?: boolean): boolean;
export function maquetteDemandee(worktree: string, maintenant?: Date): Maquette;
export function consigneMaquette(lot: string, dossier: string): string;
export function piecesManquantes(dossier: string): string[];
export function apresSession(m: Maquette | undefined, question: boolean, o?: { id?: string; maintenant?: Date }): { maquette: Maquette | undefined; ligne?: string; arret?: string };
export function apresReponse(m: Maquette | undefined, maintenant?: Date): Maquette | undefined;
