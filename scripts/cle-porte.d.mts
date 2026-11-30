export const PORTE_KEYS: readonly string[];
export const REFUS_DEUX_CLES: string;
export function clePorte(doc: unknown): { cle: 'porte' | 'orchestrate'; valeur: unknown; deux: boolean };
export function inconnuesDePorte(o: unknown): string[];
export function migrerPorte(texte: string): { texte: string; renommee: boolean; retirees: string[]; refus?: undefined } | { refus: string; texte?: undefined; renommee?: undefined; retirees?: undefined };
export function cleDuTexte(texte: string): { cle: 'porte' | 'orchestrate'; valeur: unknown; deux: boolean };
