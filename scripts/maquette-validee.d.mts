import type { Maquette } from './maquette-du-run.mjs';

export function ecransTouches(cwd: string, depuis: string, ref: string): string[] | null;
export function poserEtape(e: { id: string; worktree: string; fichier: string; maquette?: Maquette }, lot: string, quand: Date, out: (l: string) => void): string;
