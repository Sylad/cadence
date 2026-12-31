export interface Maquette { etat: 'demandee' | 'soumise' | 'repondue'; dossier: string; demandee: string; soumissions?: string[]; reponses?: string[];
  /** L1128 : le run du lot où l'humain l'a validée, quand ce run-ci la reprend. */ validee_par?: string;
  /** L1342 : la session a commité du code depuis la première réponse (noterCode) ; absent d'un état d'avant. */ codee?: boolean;
  /** L1342 : la tête du run à cette première réponse (noterTete). */ tete_reponse?: string }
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
