export const SCHEMA_BRIEF: string;
export const SCHEMA_RAPPORT: string;
export const SCHEMA_REVUE: string;
export interface Brief { schema?: string; but: string; criteres: string[]; fichiers?: string[]; hors_perimetre?: string[]; pieces?: string[] }
export interface Defaut { id: string; ou?: string; introduit_par_le_lot?: boolean; usage_normal?: boolean; scenario?: string; preuve?: string; sortie?: string; classe: 'majeur' | 'mineur'; hors_fiche?: boolean }
export function ecartsBrief(b: unknown): string[];
export function rendreBrief(b: Brief): string;
export function consigneRapport(ids: string[]): string;
export function titreDemande(demande: string | undefined): string;
export function criteresDeLaDemande(demande: string | undefined): string[];
export function dernierBloc(t: string | undefined, schema: string): { json?: Record<string, unknown>; illisible?: string } | null;
export function verifierRapport(j: Record<string, unknown>, attendus?: string[]): { ecarts: string[]; tenus: string[]; nonTenus: string[] };
export function ligneRapportJson(demande: string | undefined, rapport: string | undefined): string;
export function pourquoiPasMajeur(d: Defaut): string | null;
export function lireRevueJson(j: Record<string, unknown>, precedents?: string[], fiches?: string[]): { ecarts: string[]; majeurs?: Defaut[]; sousLots?: Defaut[]; bloquants?: { id: string; pourquoi: string }[]; declasses?: { id: string; pourquoi: string }[]; repris?: string[] };
export function lireSuivi(suivi: unknown, attendus: string[]): { corriges: string[]; nonCorriges: string[]; nonVerifies: string[] };
export function defautsMajeurs(t: string | undefined): Defaut[];
export function sousLotsDeRevue(t: string | undefined): Defaut[];
export function blocSousLots(defauts: Defaut[], sortie?: string): string;
export function revueNormalisee(sortie: string, precedente?: string, fiches?: string[]): string;
export function consigneRevue(attendus?: string[], fiches?: string[]): string;
export function consigneCorrection(pieces?: string[]): string;
export const AIDE_BRIEF: string;
export function avecBrief(a: string[], cwd: string): { args: string[]; erreur?: undefined } | { args?: undefined; erreur: string };
