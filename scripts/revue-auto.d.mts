type R = { date: string; time?: string; verdict: string; commit?: string | null; repos?: Record<string, string | null> };
export function revueAuto(repo: string, principal: string, lot: string): { revue?: { date: string; time?: string; verdict: string; commit: string; auto: true }; erreur?: string };
export function sequence<T extends R>(plan: T[], attente?: T[], fichier?: T): { derniere?: T; precedentes: T[] };
export function lectureStable<T extends { erreur?: string }>(temoin: string, lire: () => T): T;
