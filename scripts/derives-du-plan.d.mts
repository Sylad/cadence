export interface DerivesDuPlan { plan: string; commit: string; commandes: { cle: string; commande: string }[]; fichiers: string[] }
export function derivesDuPlan(repo: string): DerivesDuPlan;
export function estDerive(d: DerivesDuPlan, f: string): boolean;
