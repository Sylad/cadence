type R = { date: string; time?: string; verdict: string; commit?: string | null; repos?: Record<string, string | null> };
type A = { date: string; time?: string; verdict: string; commit: string; auto: true };
export function revueAuto(repo: string, principal: string, lot: string): { revue?: A; precedente?: A; erreur?: string };
export function sequence<T extends R>(plan: T[], attente?: T[], fichier?: T | (T | undefined)[]): { derniere?: T; precedentes: T[] };
export function lectureStable<T extends { erreur?: string }>(temoin: string, lire: () => T): T;
