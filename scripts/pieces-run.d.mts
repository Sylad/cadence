export function fichiersDePiece(c: string): { fichiers: string[]; raison?: undefined } | { raison: string; fichiers?: undefined };
export function piecesALire(pieces: string[], resoudre: (p: string) => string): string[];
export const BORNE_FICHIERS: number;
