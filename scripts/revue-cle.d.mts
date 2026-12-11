export function nonConforme(texte: string): boolean;
export function conforme(texte: string): boolean;
export function shaRevueAuto(texte: string): string | null;
export function cleRevue(r: { date: string; verdict: string; commit?: string | null; repos?: Record<string, string | null> }): string;
export function chaine<R extends { verdict: string }>(toutes: R[]): { derniere?: R; precedentes: R[] };
