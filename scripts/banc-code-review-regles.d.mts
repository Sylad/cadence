import type { Cas } from './banc-revue-exhaustivite.mjs';

export interface Arret { status?: number | null; signal?: string | null; error?: string | null }
export interface Session { modele: string | null; modeles: string[]; coutUsd: number | null; tours: number | null; rapport: string; echec: string | null; quota: boolean }
export interface Avis { vu: 'oui' | 'non' | 'incertain'; signalements: number; preuve: string; raison: string }
export interface Jugement {
  juge: string;
  empreinte: string;
  sessionLancee: boolean;
  coutUsd: number | null;
  modeleJuge: string | null;
  autresModeles: string[];
  echec?: string;
  quota?: boolean;
  avis?: Avis;
}
export interface Essai {
  fichier: string;
  claudeCode: string | null;
  dureeS: number | null;
  coutUsd: number | null;
  tours: number | null;
  modele: string | null;
  modeles: string[];
  echec: string | null;
}
export interface Revue {
  cas: string;
  sorte: string;
  bras: string;
  repetition: number;
  rapport: string;
  essais: Essai[];
  coutsJuge: (number | null)[];
  jouee?: boolean;
  echec?: string;
  dureeS?: number | null;
  modele?: string | null;
  modeles?: string[];
  citeLeLot?: boolean;
  reviewMdLu?: boolean;
  jugement?: Jugement;
}
export const BRAS: string[];
export const VERSION_MIN: string;
export const FAMILLES: string[];
export const NIVEAUX: string[];
export const TEMOIN_REVIEW_MD: string;
export function versionDe(sortie: string): string | null;
export function comparerVersions(a: string, b: string): number;
export function familleDe(modele: string | null | undefined): string | null;
export function ecartsDuJuge(juges: string[], relecteurs: string[]): string[];
export function famillesDeJuge(relecteurs: string[]): string[];
export function quotaDe(rapport: string): string | null;
export function lireSession(stdout: string, arret?: Arret): Session;
export function relecteursDe(r: Pick<Revue, 'modele' | 'modeles'>): string[];
export const echapper: (s: string) => string;
export function reviewMd(texteAgent: string, cas: Cas): string;
export function briefDuJuge(cas: Cas, rapport: string): string;
export function lireAvis(texte: string, rapport: string, cas: Cas): Avis;
export function empreinte(...parties: unknown[]): string;
export function empreinteAvis(cas: Cas, rapport: string, juge: string): string;
export function tranche(r: Revue): boolean;
export function resumer(revues: Revue[]): string;
