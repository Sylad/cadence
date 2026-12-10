import type { Normaliseur } from './golden-master.mjs';
export function empreinteArbre(cwd: string, env: NodeJS.ProcessEnv, arbre: string, norm: Normaliseur, cache?: Map<string, string>): string;
export function empreinteIndex(cwd: string, env: NodeJS.ProcessEnv, norm: Normaliseur, cache?: Map<string, string>): string;
