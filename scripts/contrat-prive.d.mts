import type { Instantane, Point } from './contrat-run.mjs';
/** Le contrat entier : la demande, chaque point avec son texte et sa citation, ses lignes ⚠. */
export type ContratEntier = { lot: string; demande: string; points: Point[]; alertes: string[]; empreinte?: string };
export type ContratCommis = { lot: string; empreinte: string; points: (Partial<Point> & { n?: number })[] };
export function normaliser(s: unknown): string;
export function phrasesDe(demande: string): string[];
/** L1322 : `run.privateContract` du cadence.yaml de `dossier`. */
export function reglagePrive(dossier: string): boolean;
export function estPrive(c: unknown): boolean;
export function garderCopie(cwd: string, contrat: ContratEntier): { empreinte: string; copie: string };
export function completer(cwd: string, lot: string, c: { empreinte?: string; points?: unknown }, secours?: Instantane): ContratEntier | null;
export function relire(cwd: string, lot: string, c: ContratCommis): ContratEntier | null;
export function marquerPublies<C extends { lot: string; points: Point[] }>(worktree: string, c: C): C;
export function pointsCommis(c: ContratEntier): Partial<Point>[];
export function contratCommis(c: ContratEntier, empreinte: string): ContratCommis;
export function sansRecopies(c: ContratEntier): { points: Point[]; retires: number };
type Ecart = { n: unknown; texte: unknown; pourquoi: string };
export function fuitesPassees(cwd: string, f: string, lot: string, instantane: Instantane, cible?: string): Ecart[];
export function recopiesAilleurs(cwd: string, f: string, instantane: Instantane, cible?: string): string[];
export function ecartsPrives(c: ContratCommis, instantane: Instantane): Ecart[];
