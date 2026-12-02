// Déclaration de scripts/vitesse-cdp.mjs (L1013) pour les tests TypeScript.
import type { Etape } from './sondes-interaction.mjs';

export interface Cdp {
  send(method: string, params?: Record<string, unknown>): Promise<any>;
  attendre(evenement: string, ms: number): Promise<any>;
  fermer(): void;
}
export interface Releve {
  erreur?: string;
  lcp?: number[];
  decalages?: Array<{ valeur: number; debut: number; entree: boolean }>;
  evenements?: Array<{ id: number; duree: number; nom?: string }>;
  manques?: string[];
}
export interface OptionsMesure { cpu: number; reseau: '4g' | 'aucun'; repos: number; charge: number; etapes: Etape[] }
export type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
export interface Transport { fetch: FetchLike; WebSocket: unknown }

export const RESEAU_4G: Readonly<{ offline: false; latency: number; downloadThroughput: number; uploadThroughput: number; connectionType: string }>;
export const OBSERVATEUR: string;
export class Refus extends Error {}
export class MesureImpossible extends Error {}
export const SONDE: string;
export function sansTete(agent: string, n: { agent?: string; ecran?: number[]; fenetre?: number[] } | null): string | null;
export function sansBarre(adresse: string): string;
export function joindreChrome(point: string, t: Transport): Promise<{ navigateur: string; agent: string }>;
export function ouvrirOnglet(point: string, fetchFn: FetchLike): Promise<{ id: string; ws: string }>;
export function fermerOnglet(point: string, id: string, fetchFn: FetchLike): Promise<void>;
export function connecter(url: string, WebSocketCtor: unknown): Cdp;
export function ralentir(cdp: Cdp, conditions: { cpu: number; reseau: '4g' | 'aucun' }): Promise<void>;
export function jouer(cdp: Cdp, etapes: Etape[], pause?: (ms: number) => Promise<void>): Promise<string[]>;
export function mesurerPage(cdp: Cdp, url: string, o: OptionsMesure, pause?: (ms: number) => Promise<void>): Promise<Releve>;
export function mesurerDansOnglet(point: string, url: string, o: OptionsMesure, t: Transport): Promise<Releve>;
