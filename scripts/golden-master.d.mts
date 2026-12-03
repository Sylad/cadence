export const GOLDEN: string;
export const INSTANT: string;
export function construirePaquet(dans: string): string;
export function normaliser(texte: string, ctx: { racine: string; pkg: string; version?: string }): string;
export function jouer(options?: { pkg?: string; filtre?: string; paralleles?: number }): Promise<Record<string, string>>;
export function lireGolden(dir?: string): Record<string, string>;
export function ecarts(attendu: Record<string, string>, obtenu: Record<string, string>): string[];
export function bilanRejeu(attendu: Record<string, string>, sorties: Record<string, string>, duree: string): { code: number; texte: string };
export function main(args: string[], io?: { out: (l: string) => void; err: (l: string) => void }): Promise<number>;
