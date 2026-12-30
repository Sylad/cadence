export const CAUSE_MAX: number;
interface EtatCause { etat: string; detail?: string; cible?: string; integre?: string; perime?: { probleme: string }[]; cause?: string }
export function enBref(sortie: string): string;
export function causeDuRun(e: EtatCause): string | undefined;
export function poserCause<E extends EtatCause>(e: E): E;
export function noteCause(e: EtatCause, vu: string): string;
export function notesArret<E extends EtatCause & { rapport_tour?: unknown; rapport_sans_marqueur?: unknown }>(e: E, vu: string, origine: (e: E) => string): string[];
export function ecrireEtat<E extends EtatCause & { fichier: string }>(e: E, fichier?: string): E;
