export type Limite = 'hebdo' | 'opus' | '5h' | 'mensuelle' | 'inconnue';
/** Le quota d'un run. `raison` : pourquoi `reprise` est null quand l'heure manque ou ne se croit pas ; `source` : le champ fixe qui l'a dit, absent quand
 * seule la ligne du CLI (« You've hit your … ») l'a dit. */
export interface Quota { limite: Limite; reprise: string | null; texte: string; raison?: string; source?: string }
/** Ce que la reconnaissance lit d'une session : son flux et ce que `lire` (v2/src/session/claude.ts) en a tiré. */
export interface SessionLue { stdout: string; session: string; echec: string | null; statut?: number | null; sousType?: string; messages: { marque?: true }[] }
export function nomLimite(l: Limite | undefined): string;
export function citer(q: Quota): string;
export function repriseBornee(t: number, occurrences: number[], limite: Limite): { reprise: string | null; raison?: string };
export const SANS_HEURE: { reprise: null; raison: string };
export function limiteDite(nom: string | undefined, texte: string, s?: SessionLue): Limite | undefined;
export function rapportDeLimite(texte: string, s?: SessionLue): boolean;
export function limiteDuFlux(s: SessionLue, texte: string, maintenant: Date, dite?: Limite): Quota | null;
export function completerLimite(fixe: Quota | null, lu: Quota | null): Quota | null;
