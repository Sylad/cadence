import type { PartiePorte } from './etapes-porte.mjs';
export const REJEUX_MAX: number;
export const REJEU_MS: number;
export interface CibleRejeu { fichier: string | null; commande: string; filtre?: boolean; titreNode?: boolean }
export type Rejeu = { forme: string; cible: (nom: string, sortie: string) => CibleRejeu | null; raison?: undefined } | { raison: string; forme?: undefined; cible?: undefined };
export function rejeuDeLaCommande(run: string, declare: string | undefined, dossier: string, partie?: PartiePorte): Rejeu;
export function rejeuxDesTests(orchestrate: unknown, racine: string): Map<string, Rejeu>;
export function rejeuDeCommandeJouee(rejeux: Map<string, Rejeu>, commande: string): Rejeu | undefined;
export function testsReussis(sortie: string): number;
export function rougesDotnet(sortie: string): string[];
export function envRejeu(env: NodeJS.ProcessEnv, coeurs?: number, charge?: number, coeursMachine?: number): NodeJS.ProcessEnv;
export const WORKERS_REDUITS: number;
export function fichiersEnCoursRpc(sortie: string): { fichiers: string[]; appel: string } | null;
export interface Joue { code: number; sortie: string; ms: number; plafond?: true }
export function jouerRejeu(commande: string, cwd: string, memoire?: string | null, o?: { sonde?: import("./plafond-memoire.mjs").Sonde; lire?: (unite: string) => string | null; workers?: number }): Joue;
export interface Rejoue { sensibles: { test: string; ms: number; erreur?: string }[]; rouges: string[]; raison?: string }
export function rejouerRouges(sortie: string, rejeu: Rejeu | undefined, jouer: (commande: string, o?: { workers: number }) => Joue): Rejoue;
