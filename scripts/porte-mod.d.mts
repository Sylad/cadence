export interface Lancement {
  status: number;
  output: string;
}
export function versionDesTypes(types: string): string | null;
export function typesDuMod(opts: { dir: string; mods?: string }): 'présents' | 'copiés' | 'rafraîchis' | null;
export function porteDuMod(opts: { dir: string; mods?: string; run?: (commande: string, args: string[]) => Lancement }): { ok: boolean; output: string };
