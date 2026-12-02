// Déclaration de scripts/vitesse.mjs (L1013) pour les tests TypeScript.
import type { Etape } from './sondes-interaction.mjs';
import type { FetchLike, OptionsMesure, Releve } from './vitesse-cdp.mjs';

export type Metrique = 'lcp' | 'inp' | 'cls';
export type Valeurs = Record<Metrique, number | null>;
export type Budget = Partial<Record<Metrique, number>>;
export interface Page { route: string; budget: Budget; interaction?: string; etapes?: Etape[] }
export interface Config {
  cdp?: string; base?: string; cpu: number; reseau: '4g' | 'aucun'; tolerance: number; repos: number; charge: number;
  budget: Record<Metrique, number>; pages?: Page[];
}
export type Ecart = { type: 'budget'; metrique: Metrique; valeur: number; limite: number } | { type: 'regression'; metrique: Metrique; valeur: number; avant: number };
export interface Conditions { cpu: number; reseau: '4g' | 'aucun' }
export interface Resultat { route: string; url: string; interaction: string | null; valeurs: Valeurs; budget: Budget; precedente: Partial<Valeurs> | null; ecarts: Ecart[]; nonMesures: string[] }
export interface Mesure { conditions: Conditions; pages: Resultat[]; bilan: { budget: number; regressions: number; nonMesurees: number } }
export interface Rapport extends Mesure { date: string; cdp: string; navigateur: string; garde: boolean }
export interface Gardee { version: 1; date: string; conditions: Conditions; pages: Record<string, Valeurs & { date: string }> }
export interface Preparee { config: Config & { cdp: string }; pages: Page[]; json: boolean; garder: boolean }

export const BUDGET: Readonly<Record<Metrique, number>>;
export const DEFAUTS: Readonly<Config>;
export const PLANCHERS: Readonly<Record<Metrique, number>>;
export const METRIQUES: Metrique[];
export const FICHIER_MESURES: string;
export const AIDE: string;
export function lireVitesse(valeur: unknown, fichier: string): Config | null;
export function routesDesAttendus(texte: string): string[];
export function lcpDe(entrees: number[] | undefined): number | null;
export function clsDe(decalages?: Releve['decalages']): number;
export function inpDe(evenements?: Releve['evenements']): number | null;
export function metriquesDe(releve: Releve): Valeurs;
export function budgetDe(config: Config, page: Page): Budget;
export function juger(valeurs: Partial<Valeurs>, budget: Budget, precedente: Partial<Valeurs> | null, tolerance: number): Ecart[];
export function nonMesures(page: Page, releve: Releve, valeurs: Valeurs): string[];
export function conditionsDe(config: Config): Conditions;
export function lirePrecedente(racine: string): Gardee | null;
export function precedenteDe(precedente: Gardee | null, conditions: Conditions, route: string): (Valeurs & { date: string }) | null;
export function aGarder(precedente: Gardee | null, conditions: Conditions, resultats: Array<{ route: string; valeurs: Valeurs }>, date: string): Gardee;
export function valeurLue(m: Metrique, v: number | null): string;
export function valeurDistincte(m: Metrique, v: number, autre: number): string;
export function formater(rapport: Rapport): string;
export function codeSortie(rapport: Pick<Mesure, 'bilan'>): 0 | 1 | 3;
/** La lecture de la clé qa: de cadence.yaml : readQaSettings de src/qa-keys.ts. */
export type LireQa = (qa: unknown, file: string, workRoot?: string) => { qaExpectations?: string };
export function preparer(argv: string[], cwd: string, lireQa: LireQa): Promise<Preparee>;
export function mesurerTout(p: Preparee, precedente: Gardee | null, mesurer: (url: string, o: OptionsMesure) => Promise<Releve>): Promise<Mesure>;
export function main(argv: string[], io: { cwd: string; out: (l: string) => void; err: (l: string) => void; fetch?: FetchLike; WebSocket?: unknown; lireQa?: LireQa; now?: () => Date }): Promise<number>;
