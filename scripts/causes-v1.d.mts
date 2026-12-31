/** Ce que la section lit d'un état de `cadence run` (sous-ensemble de `Etat`, v2/src/run/run.ts). */
/** `travail` : les tronçons où le run travaille (revue L919), absents des états plus anciens. */
export interface RunCause {
  id: string; repo?: string; depot?: string; lot?: string; etat: string; debut: string; travail?: { debut: string; fin: string }[]; session?: string; clos?: unknown;
  correction_revue?: boolean; revue?: { verdict: string }; revue_ux?: { verdict: string };
  corrections?: { rouge?: string }[]; passes?: { modele?: string }[]; portes?: { ciblee: boolean; ok: boolean; duree_s: number }[];
  reponses?: { date: string; etat: string }[];
}
export interface C4 { ajoutees: number; retirees: number; lignes: number; budget: number; optionsAjoutees: [string, string][] }
export const ECART_FICHE: RegExp;
export const PORTES_MAX: number;
export const V1: Record<'C1' | 'C2' | 'C3' | 'C4' | 'C5', string>;
export function cleLot(r: RunCause): string;
export function ligneC1(lots: Map<string, RunCause[]>): string;
export function ligneC2(lots: Map<string, RunCause[]>): string;
export function tempsTravail(r: RunCause): number | null;
export function ligneC3(runs: RunCause[]): string;
export function ligneC4(c4: C4 | null): string;
export function ligneC5(lots: Map<string, RunCause[]>): string;
export function lignesCausesV1(o: { runs: RunCause[]; depuis: Date; jusqua: Date; c4: C4 | null }): string[];
export function lireRuns(dossier: string): RunCause[];
export function c4DuDepot(repo: string, depuis: Date): C4 | null;
