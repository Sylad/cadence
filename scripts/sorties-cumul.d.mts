/** Ce que ces calculs lisent d'un résultat de séquence (v2/src/sequence/passage.ts, ResultatSequence). */
export type ResultatSorties = { run: string; sequence: string; sorties_attendues?: number; etapes?: Record<string, { k: number; mesure?: { debut?: string; fin?: string; sessions?: string[] } }[]>;
  jugement: { meca: Record<string, { sorties?: { i: number; k: number; sortie: string }[] } | undefined> } | null };
export type Perdu = { parK: { k: number; vert: boolean }[]; cumul: { k: number; raison: string } | null };
export function signatureSorties(r: ResultatSorties, ref: string, cand: string): string | undefined;
export function sortiesDuCumul(r: { sorties_attendues?: number }, cumul?: { rs: { sorties_attendues?: number }[] }): number;
export function sortiesMelees(rs: ResultatSorties[], ref: string, cand: string): string | null;
export function rapportsMeles(lus: { r: ResultatSorties; cand: string; nom: string; repetition?: number }[], ref: string): string | null;
type CritereLu = { nom: string; valeur: string; seuil: string; ok: boolean; bloquant: boolean };
type VerdictLu = { vert: boolean; criteres: CritereLu[] };
export function repetitionsDuRapport(chemin: string, lu: { repetition?: unknown; repetitions?: unknown; verdict?: VerdictLu }): { repetition?: number; repetitions: number };
export function rejugeSeul(v: VerdictLu, avant: VerdictLu | undefined, n: number, run: string, sorties: boolean): { v: VerdictLu; lignes: string[] };
export function cumulsPartiels(lus: { r: { run: string }; nom: string; repetition?: number; repetitions: number }[]): string[];
export function raisonPerdu(p: Perdu): string | null;
export function sautees(id: string, n: number, verts: boolean[], p: Perdu): string[];
export function arretees(id: string, n: number, ks: number[], p: Perdu): string[];
