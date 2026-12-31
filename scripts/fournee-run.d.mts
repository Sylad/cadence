/** Ce qui dit les lots d'un run : son état, une inscription, une mention rendue par une machine. */
export interface AvecLots { lot?: unknown; lots?: unknown }
export function lotsDuRun(e: AvecLots | null | undefined): string[];
export function champLots(e: AvecLots | null | undefined): { lots?: string[] };
export function lotsJoues(e: AvecLots & { etat?: string; lots_sans_commit?: string[] | null }): string[];
export function lotsDits(e: AvecLots): string;
export function fourneeDite(e: AvecLots): string;
export function optionAvec(e: AvecLots): string;
export function lireAvec(lot: string | undefined, avec: string | undefined): string[] | undefined;
export function citeLot(message: string, id: string): boolean;
export function refusFournee(fournee: string[], repo: string, o: { registre: string; occupant: (verrou: string) => unknown; sauf?: string; reprenable: (e: { worktree: string; session?: string }) => boolean; raf?: string }): string | null;
export function garderFournee(fournee: string[] | undefined, repo: string, o: { registre: string; occupant: (verrou: string) => unknown; sauf?: string; reprenable: (e: { worktree: string; session?: string }) => boolean; raf?: string }): void;
export function phraseLots(e: AvecLots, type: string): string;
export function lotsHorsFournee(message: string, lots: string[]): string[];
export function lotsDuBrief(brief: string): string[];
export function detailLots(e: AvecLots, repo: string, raf?: string): string;
export function noterLotsSansCommit<E extends AvecLots & { worktree: string; etat?: string; lots_sans_commit?: string[] | null }>(e: E, depuis: string): E;
export function lignesLots(e: AvecLots & { etat?: string; lots_sans_commit?: string[] | null }): string[];
export const AIDE_AVEC: string;
