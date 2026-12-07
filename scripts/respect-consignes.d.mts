export interface Pas { type: 'outil' | 'texte'; nom?: string; entree?: Record<string, unknown>; erreur?: boolean; texte?: string }
export interface Session { fichier: string; cwd: string; brief: string; pas: Pas[] }
export function lireSession(texte: string, fichier?: string): Session;
export interface Commit { i: number; erreur: boolean; mots: string[]; message: string | null }
export function commits(s: Session): Commit[];
export interface Consigne { id: string; source: string; dans: string; garde: string | null; texte: string; mesure: (s: Session) => { ok: boolean; preuve: string } | null }
export const CONSIGNES: Consigne[];
export const NON_OBSERVABLES: [string, string][];
export interface Mesure { id: string; texte: string; source: string; garde: string | null; applicables: number; suivies: number; ecarts: { fichier: string; preuve: string }[] }
export function mesurer(sessions: Session[], catalogue?: Consigne[]): Mesure[];
export const ECHANTILLON_MIN: number;
export function verdict(m: Pick<Mesure, 'applicables' | 'suivies' | 'garde'>): string;
export function rendre(mesures: Mesure[], nSessions: number, detail?: boolean): string;
export function transcriptions(chemin: string): string[];
