export interface WorkersPorte { workers: number; part: number; raison: string }
export function entierPositif(v: unknown): number | null;
export function partDeLaMachine(coeurs: number, sessions: number): number;
export function sessionsDe(env: Record<string, string | undefined>): number;
export function workersSelonCharge(o: { env?: Record<string, string | undefined>; coeurs: number; charge: number; coeursMachine?: number }): WorkersPorte;
export interface CoeursLus { coeurs: number; coeursMachine: number; charge: number }
export function quotaCgroup(lire?: (chemin: string) => string, racine?: string): number | null;
export function lireMachine(o?: { dispo?: number; quota?: number | null; tous?: number; charge?: number }): CoeursLus;
export function coeursPosesOuLus(o?: { coeurs?: number; charge?: number; coeursMachine?: number }): { coeurs: number; coeursMachine?: number; charge: number };
export function workersDeLaMachine(env: Record<string, string | undefined>, lire?: { coeurs: number; charge: number; coeursMachine?: number }): WorkersPorte;
export function delaiSelonWorkers(ms: number, w: { workers: number; part: number }): number;
export function delaiMaxSelonWorkers(ms: number): number;
export function ligneWorkers(qui: string, w: WorkersPorte, ms?: number): string;
export function delaiSousCharge(ms: number, charge?: number, coeurs?: number): number;
