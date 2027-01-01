export function fichiersDePiece(c: string): { fichiers: string[]; raison?: undefined } | { raison: string; fichiers?: undefined };
export { avecFigures } from './figures.mjs';
export function piecesALire(pieces: string[], resoudre: (p: string) => string, o?: { relire?: boolean }): string[];
export const BORNE_FICHIERS: number;
export function referencesALire(pieces: string[], vus: { mot: string; docs: string[] }[], resoudre: (p: string) => string, o?: { jointe?: string; depot?: string; dans?: string }): { parDoc: Map<string, string[]>; tous: string[] };
export const BORNE_OCTETS: number;
export function taille(n: number): string;
export function court(n: number): string;
export function notesDesMots(o: { repo: string; run?: { lot?: string; principal?: string }; regles: number; duLot?: string; cites: { mot: string; docs: string[] }[]; pieces: string[]; joints: Map<string, string[]>; chemin: (repo: string, p: string) => string }): string[];
/** L1276 : ce qu'un run a à lire, gardé dans son état ; `pieces_octets` : la taille de chaque pièce au lancement (cadence inspect). */
export interface Lecture { mode: 'complet' | 'leger'; pieces: string[]; pieces_octets?: Record<string, number | null>; /** L1389 : la pièce qui est la doc de cadence analyse, dans la copie du lancement. */ doc_analyse?: string }
export function lecture(mode: Lecture['mode'], pieces: string[]): Lecture;
export function aLireDuRun(a: { repo: string; demande: string; pieces: string[]; run?: { lot?: string }; dans?: string }, vus: { mot: string; docs: string[] }[], resoudre: (p: string) => string):
  { parDoc: Map<string, string[]>; tous: string[]; donnees: string[] };
export function docAnalyseJointe(repo: string, demande: string, lot: string | undefined, pieces: string[]): string | undefined;
