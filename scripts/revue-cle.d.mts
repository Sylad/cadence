export function nonConforme(texte: string): boolean;
export function conforme(texte: string): boolean;
export function shaRevueAuto(texte: string): string | null;
export function cleRevue(r: { date: string; verdict: string; commit?: string | null; repos?: Record<string, string | null> }): string;
export function memeCle(a: string, b: string): boolean;
export function poser<R extends { date: string; verdict: string; commit?: string | null; repos?: Record<string, string | null> }>(avant: R[], ancien: R | undefined, nouveau: R): { perime?: true; avant: R[]; courante: R };
export function chaine<R extends { verdict: string }>(toutes: R[]): { derniere?: R; precedentes: R[] };
