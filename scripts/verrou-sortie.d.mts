export interface Verrou { rang: number; tenir(): void; liberer(): void }
export interface EtatVerrou { n: number; contenu: string | null }
export function etatDe(dossier: string): EtatVerrou;
export function prendreVerrou(sortie: string, o?: { etat?: (dossier: string) => EtatVerrou }): Verrou;
