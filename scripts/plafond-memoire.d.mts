import type { SpawnSyncOptions, SpawnSyncReturns } from 'node:child_process';
export const VARIABLE_PLAFOND: string;
export function plafondMemoireDuFichier(fichier: string, env?: NodeJS.ProcessEnv | Record<string, string | undefined>): string | null;
export function plafondMemoireDuDepot(dossier: string, env?: NodeJS.ProcessEnv | Record<string, string | undefined>): string | null;
export type Sonde = { ok: true; raison?: undefined } | { ok: false; raison: string };
export type Quoi = 'porte' | 'session';
type Lancer = (commande: string, args: string[], o: object) => { status: number | null; stderr?: string | null; error?: (Error & { code?: string }) | undefined };
export function optionsScope(plafond: string, quoi: Quoi): string[];
export function systemdUtilisateur(o?: { plateforme?: NodeJS.Platform; lancer?: Lancer; plafond?: string; quoi?: Quoi }): Sonde;
export interface SondeDe { sonde?: Sonde; lancer?: Lancer; plateforme?: NodeJS.Platform }
export function sousPlafond(plafond: string | null, quoi: Quoi, argv: string[], o?: SondeDe): { argv: string[]; unite?: string; repli?: string };
export interface EtatScope { LoadState?: string; ActiveState?: string; Result?: string }
export function resultatDuScope(unite: string, o?: { montrer?: (unite: string) => EtatScope | null; attendre?: (ms: number) => void; delaiMs?: number; pasMs?: number }): string | null;
export function plafondAtteint(unite: string | undefined, r: { status: number | null; signal?: NodeJS.Signals | string | null }, lire?: (unite: string) => string | null): boolean;
export function lignePlafondAtteint(quoi: string, plafond: string): string;
export function ligneSessionTuee(plafond: string): string;
export function ligneRepli(qui: string, plafond: string | null, o?: SondeDe & { quoi?: Quoi | Quoi[] }): string | null;
export function plafondDuRun(worktree: string, env?: NodeJS.ProcessEnv): string | null;
export function sessionPlafonnee(worktree: string, o?: { sonde?: Sonde }): { argv: string[]; apres: (code: number, out: (l: string) => void) => void };
export function lignesRepli(qui: string, plafond: string | null, o?: SondeDe & { quoi?: Quoi | Quoi[] }): string[];
export function jouerSousPlafond(plafond: string | null, commande: string, options: SpawnSyncOptions & { encoding: BufferEncoding }, o?: { sonde?: Sonde; lire?: (unite: string) => string | null }): { r: SpawnSyncReturns<string>; plafond: boolean };
