export interface Verrou { tenir(): void; liberer(): void }
export function reprendreOrphelin(f: string, sortie: string, lu?: string | null): void;
export function prendreVerrou(sortie: string): Verrou;
