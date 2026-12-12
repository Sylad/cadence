import type { Cas } from './banc-revue-exhaustivite.mjs';
import type { Arret, Jugement, Revue } from './banc-code-review-regles.mjs';

export interface Lancement { stdout: string; stderr: string; arret: Arret; dureeS: number }
export type Lanceur = (args: string[], cwd: string) => Lancement;
export interface Banc { lot: string; modele: string; niveau: string; juge: string; agent: string; cas?: Record<string, string>; revues: Revue[] }
export const OUTILS_INTERDITS: string;
export function exigerVersion(commande?: string): string;
export function casDuBanc(cas?: Cas[]): Cas[];
export function empreinteCas(cas: Cas): string;
export function argsAgent(brief: string, definition: object, modele: string): string[];
export function brancheDuLot(cas: Cas): string;
export function argsCodeReview(niveau: string, cas: Cas, modele: string): string[];
export function argsJuge(brief: string, juge: string): string[];
export function monterRevue(cas: Cas, depot: string, bras: string, texteAgent: string): string;
export function fichiersDuLot(cas: Cas): string[];
export function citeLeLot(cas: Cas, rapport: string): boolean;
export function lancerClaude(args: string[], cwd: string): Lancement;
export function juger(o: { cas: Cas; rapport: string; juge: string; relecteurs: string[]; lancer?: Lanceur; passage?: { modeleJuge: string | null } }): Jugement;
export function avisValable(r: Revue, cas: Cas, rapport: string, juge: string): boolean;
export function avancer(sortie: string, o?: { argv?: string[]; rejouer?: boolean; lancer?: Lanceur; cas?: Cas[]; version?: string }): string;
export function planDuBanc(cas: Cas[], bras: string[], repetitions: number): Revue[];
export function main(argv: string[], o?: { lancer?: Lanceur }): string;
