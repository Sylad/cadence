import type { Mesure, OutilAnalyse } from './analyse.mjs';
export interface Gel { outil: OutilAnalyse; mesure: Mesure; fichier: string; ou: string }
export function gelerAuPremierPassage<R extends { nom: string; config(chemin: string): string | null }>(p: { racine: string; outils: OutilAnalyse[]; ref: R | null; departs: OutilAnalyse[]; contre?: string; mesurer(racine: string, outil: OutilAnalyse): Mesure }): { ref: R | null; gels: Gel[] };
export function ecrireGels(io: { out(ligne: string): void }, gels: Gel[]): void;
export const LIGNE_GEL: string;
