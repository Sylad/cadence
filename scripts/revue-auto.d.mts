export function revueAuto(repo: string, principal: string, lot: string): { revue?: { date: string; verdict: string; commit: string; auto: true }; erreur?: string };
export function avecFichier<R extends { date: string; verdict: string }>(plan: R[], fichier?: R): R[];
export function lectureStable<R extends { erreur?: string }>(temoin: string, lire: () => R): R;
