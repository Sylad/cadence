export function ligneSansIntegration(e: { id: string; branche: string; cible: string }, commits: number): string;
export function champsSansIntegration(sans: boolean | undefined): { sans_integration?: true };
export function laisserCible<B, T>(e: { id: string; branche: string; cible: string; worktree: string; etat: string; detail: string; sans_integration?: true }, cible: string,
  p: { detail?: () => string; fin: () => T }, b: B): B | T;
export function etatAReviser(e: { branche: string }, vu: string): string;
