export function fichiersDePiece(c: string): { fichiers: string[]; raison?: undefined } | { raison: string; fichiers?: undefined };
export { avecFigures } from './figures.mjs';
export function piecesALire(pieces: string[], resoudre: (p: string) => string, o?: { relire?: boolean }): string[];
export const BORNE_FICHIERS: number;
export function referencesALire(pieces: string[], vus: { mot: string; docs: string[] }[], resoudre: (p: string) => string, o?: { jointe?: string; depot?: string }): { parDoc: Map<string, string[]>; tous: string[] };
export const BORNE_OCTETS: number;
export function taille(n: number): string;
export function aLireDuRun(a: { repo: string; demande: string; pieces: string[]; run?: { lot?: string } }, vus: { mot: string; docs: string[] }[], resoudre: (p: string) => string):
  { parDoc: Map<string, string[]>; tous: string[]; donnees: string[] };
export function docAnalyseJointe(repo: string, demande: string, lot: string | undefined, pieces: string[]): string | undefined;
