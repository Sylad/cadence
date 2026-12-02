export interface WorkersPorte { workers: number; raison: string }
export function workersSelonCharge(o: { env?: Record<string, string | undefined>; coeurs: number; charge: number }): WorkersPorte;
export function workersDeLaMachine(env: Record<string, string | undefined>, lire?: { coeurs: number; charge: number }): WorkersPorte;
export function ligneWorkers(qui: string, w: WorkersPorte): string;
export function delaiSousCharge(ms: number, charge?: number, coeurs?: number): number;
