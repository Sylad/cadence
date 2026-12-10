export function fichiersDePiece(c: string): { fichiers: string[]; raison?: undefined } | { raison: string; fichiers?: undefined };
export { avecFigures } from './figures.mjs';
export function piecesALire(pieces: string[], resoudre: (p: string) => string): string[];
export const BORNE_FICHIERS: number;
export function referencesALire(pieces: string[], docs: string[], resoudre: (p: string) => string): { parDoc: Map<string, string[]>; tous: string[] };
