/** Ce que ces lignes lisent d'un critère et d'un verdict (v2/src/bench/verdict.ts, Critere et Verdict). */
export type CritereLu = { nom: string; valeur: string; seuil: string; ok: boolean; bloquant: boolean };
export type VerdictLu = { vert: boolean; criteres: CritereLu[] };
export function titre(v?: VerdictLu): string;
export function etat(c: CritereLu): string;
export function rougesDe(v: VerdictLu): string;
export function criteresLus(avant: VerdictLu | undefined, v: VerdictLu): string[];
