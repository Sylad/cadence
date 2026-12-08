export interface CompteContexte { passes: number; non_mesurees: number; appels: number; somme: number; max: number; au_dela_200k: number; compactages: number;
  sources: Record<string, number>; moyen: number | null }
export interface MesureContexte { runs: number; integres: number; cout_moyen_integre: number | null; total: CompteContexte; parSorte: Record<string, CompteContexte> }
export function sorte(quoi: string | undefined): string;
export function mesurer(etats: unknown[]): MesureContexte;
export function rendre(r: MesureContexte, dossier: string, depuis?: string): string;
