import type { Maquette } from './maquette-du-run.mjs';

export function ecransTouches(cwd: string, depuis: string, ref: string): string[] | null;
export function noterCode(cwd: string, cible: string, m: Maquette | undefined): Maquette | undefined;
export function poserEtape(e: { id: string; worktree: string; fichier: string; maquette?: Maquette }, lot: string, quand: Date, out: (l: string) => void): string;
