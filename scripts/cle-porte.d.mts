export const PORTE_KEYS: readonly string[];
export const REFUS_DEUX_CLES: string;
export const REFUS_ANCIENNE_CLE: string;
export function clePorte(doc: unknown): { valeur: unknown; refus?: string };
export function inconnuesDePorte(o: unknown): string[];
export function migrerPorte(texte: string): { texte: string; renommee: boolean; retirees: string[]; refus?: undefined } | { refus: string; texte?: undefined; renommee?: undefined; retirees?: undefined };
export function cleDuTexte(texte: string): { valeur: unknown; refus?: string };
