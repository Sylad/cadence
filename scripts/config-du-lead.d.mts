type Lieu = { worktree: string; cible: string };
export interface Juges {
  arretDuRun(commandes: number, e: Lieu, sansPorte?: boolean): boolean;
  detailArret(e: Lieu, etapes: { commandes: string[]; refus?: string }): string;
  rougeAvecConfig(e: Lieu, rouge: string | null | undefined, g: { ok: boolean } | null): string | undefined;
}
export function jugesAbsents(cause: unknown, chemin?: string): Juges;
export function chargerJuges(importer?: (url: string) => Promise<unknown>, source?: URL, compile?: URL): Promise<Juges>;
export const juges: Juges;
