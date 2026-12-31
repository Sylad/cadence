export function lotEtTache<L extends { tasks?: readonly { id: string }[] }>(
  lire: (id: string) => L | undefined, id: string,
): { lot: L; tache?: NonNullable<L['tasks']>[number] } | undefined;
export function closAuPlan(
  lire: (id: string) => { id: string; status: string; tasks?: readonly { id: string; status: string }[] } | undefined, id: string,
): string | null;
export function lotClosAuPlan(repo: string, id: string | undefined, raf?: string): string | null;
/** Un lot tel que `raf list --json` le rend (sous-ensemble). */
export interface LotListe { id: string; title: string; status: string; after?: string[]; notes?: { date: string; text: string }[]; tasks?: { id: string; title: string; status: string }[] }
export function lireLots(repo: string, raf?: string): { lots: LotListe[]; erreur?: string };
