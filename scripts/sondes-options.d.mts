// Déclaration de scripts/sondes-options.mjs pour les tests TypeScript.
import type { Options } from './sondes-interaction.mjs';

export const DEFAUTS: Readonly<Options>;
export function lireOptions(argv: string[]): Options & { url: string };
export function optionsBarres(barres: boolean): { ignoreDefaultArgs?: string[] };
export function libelleBarres(barres: boolean | undefined): string;
export interface EtatSession { cookies: Array<Record<string, unknown>>; origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }> }
export interface ResumeSession { fichier: string; cookies: number; expires: number; origines: number }
export function lireEtatSession(chemin: string, lu?: string, maintenant?: number): { etat: EtatSession; resume: ResumeSession };
export function libelleSession(session: ResumeSession | undefined): string;
