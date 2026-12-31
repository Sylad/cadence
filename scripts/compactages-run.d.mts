/** Les compactages d'un run (L1304), gardés dans son état ; `ms` : la somme des durées connues ; `sans_duree` : compactages dont la transcription ne dit
 * pas la durée ; `duree_s` : la durée du run à la mesure ; `seuil_pct` : le seuil du projet, null quand il n'en veut pas. */
export interface Compactages { nombre: number; ms: number; sans_duree: number; sessions_illisibles: number; duree_s: number; seuil_pct: number | null }
/** Ce que la mesure lit d'un état de run (sous-ensemble de `Etat`, v2/src/run/run.ts). */
export interface EtatMesure { repo: string; worktree: string; session: string; debut: string; cout_sessions?: Record<string, unknown>; compactages?: Compactages }
type Env = Record<string, string | undefined>;
export function seuilDuDepot(dossier: string): number | null;
export function compactagesDeTranscript(texte: string): Map<string, number | null>;
export function mesurerCompactages(e: EtatMesure, env: Env, maintenant?: number): Compactages | null;
export function noterCompactages<E extends EtatMesure>(e: E, env: Env, maintenant?: number): E;
export function partCompactage(c: Compactages): number | null;
export function compactagePerdu(c: Compactages | null | undefined): boolean;
export function aDireCompactages(c: Compactages): boolean;
export function direMesure(m: { nombre: number; minutes: number; part: number | null; sans_duree: number; sessions_illisibles: number }): string;
export function direCompactages(c: Compactages): string;
export function suffixeCompactage(c: Compactages | null | undefined): string;
