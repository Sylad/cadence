export function depotPrincipal(repo: string): string;
export function noterDossierRuns(repo: string, dossier: string): boolean;
export function runsDuDepot(dossier: string, repo: string): { id: string; repo: string; depot?: string; lot?: string; portes?: ({ ciblee?: unknown; duree_s?: unknown } | null)[] }[];
export function runsDuLot(dossier: string, repo: string, lot: string, id: string): { id: string; repo: string; depot?: string; lot?: string }[];
export function revuesDuLotListe<R extends { verdict: string }>(l: { review?: R; ux?: R; prior_reviews?: unknown; prior_ux?: unknown }): { revue?: R; ux?: R; avant: R[]; avantUx: R[] };
