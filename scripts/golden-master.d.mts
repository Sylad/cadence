export const GOLDEN: string;
export const INSTANT: string;
export function construirePaquet(dans: string): string;
export const OUTILS: string[];
export function cheminReduit(dans: string, chemin?: string): string;
export function optionsNode(module: string): string;
export interface Photographie { fichiers: Record<string, { texte: string; exec: boolean }>; refs: Record<string, string> }
export function photographier(zones: { projet: string; home?: string; service?: string; tmp?: string; parent?: string; env?: NodeJS.ProcessEnv }): Photographie;
export const SANS_SAUT_FINAL: string;
export function exact(texte: string): string;
export function blancsVisibles(texte: string): string;
export function ecartsHorsArbre(avant: Photographie, apres: Photographie): string;
export function etiquettesCommits(projet: string, env?: NodeJS.ProcessEnv): [string, string][];
export function normaliser(texte: string, ctx: { racine: string; pkg: string; version?: string; chemins?: [string, string][]; commits?: [string, string][] }): string;
export function jouer(options?: { pkg?: string; filtre?: string; noms?: string[]; ordre?: 'inverse'; paralleles?: number }): Promise<Record<string, string>>;
export function lireGolden(dir?: string): Record<string, string>;
export function ecarts(attendu: Record<string, string>, obtenu: Record<string, string>): string[];
export function bilanRejeu(attendu: Record<string, string>, sorties: Record<string, string>, duree: string): { code: number; texte: string };
export function main(args: string[], io?: { out: (l: string) => void; err: (l: string) => void }): Promise<number>;
