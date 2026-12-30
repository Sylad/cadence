export const SAUT_MIN_MS: number;
export interface MesureHorloge { ecart: number; a: number }
export function mesurer(mur: () => number, monotone: () => number): MesureHorloge | null;
export function sautEntre(avant: MesureHorloge, apres: MesureHorloge): number;
/** Une veille : les sauts de l'heure murale vus (ms, signés), pourquoi elle ne voit rien (null : elle voit), son arrêt ; `mesurer` : une veille dont
 * `sauts()` ne prend pas de mesure (hôte) en prend une, à attendre avant de les lire. */
export interface VeilleHorloge { sauts(): number[]; inconnu(): string | null; arreter(): void; mesurer?(): Promise<void> }
export function veillerHorloge(o?: { decalage?: Int32Array }): VeilleHorloge;
export function scriptVeilleHote(dossier: string): string;
export const AUCUNE_MESURE: string;
export function lireVeilleHote(sortie: string): { sauts: number[]; inconnu: string | null };
export function mesureRendue(sortie: string): number;
export interface SuiviHorloge { avant(out: (ligne: string) => void): void; rouge(): string; mesurer(): Promise<void>; sous(sortie: string, out: (ligne: string) => void): string; fin(): void }
export function suivreHorloge(qui: string, veille?: VeilleHorloge): SuiviHorloge;
export function ligneHorloge(ligne: string): 'instable' | 'inconnu' | null;
