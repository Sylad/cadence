type R = { date: string; verdict: string; commit?: string | null; repos?: Record<string, string | null>; ux?: true };
type Run = { etat: string; debut?: string; revue?: R; revue_ux?: R };
export function revuesNonConformes(runs: Run[], revue?: R | R[], precedentes?: R[]): R[];
export function revueApresIntegre(runs: Run[], revue?: R): boolean;
