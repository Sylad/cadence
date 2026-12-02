export interface WorkersPorte { workers: number; part: number; raison: string }
export function entierPositif(v: unknown): number | null;
export function partDeLaMachine(coeurs: number, sessions: number): number;
export function sessionsDe(env: Record<string, string | undefined>): number;
export function workersSelonCharge(o: { env?: Record<string, string | undefined>; coeurs: number; charge: number }): WorkersPorte;
export function workersDeLaMachine(env: Record<string, string | undefined>, lire?: { coeurs: number; charge: number }): WorkersPorte;
export function delaiSelonWorkers(ms: number, w: { workers: number; part: number }): number;
export function delaiMaxSelonWorkers(ms: number): number;
export function ligneWorkers(qui: string, w: WorkersPorte, ms?: number): string;
export function delaiSousCharge(ms: number, charge?: number, coeurs?: number): number;
