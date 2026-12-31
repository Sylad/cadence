import type { Maquette } from './maquette-du-run.mjs';

export function noterEcran(e: { worktree: string; cible: string; lot?: string; ecrans?: string[]; maquette?: Maquette }): void;
export function noterCode(cwd: string, cible: string, m: Maquette | undefined, ref?: string, garder?: (sujet: string) => boolean): Maquette | undefined;
export function poserEtape(e: { id: string; worktree: string; fichier: string; maquette?: Maquette }, lot: string, quand: Date, out: (l: string) => void, relues?: string[]): string;
export function refDuRun(e: { integre?: string; etat?: string; tete?: string; clos?: { tete?: string }; branche?: string }): string | undefined;
export function ecransTouches(cwd: string, depuis: string, ref: string): string[] | null;
