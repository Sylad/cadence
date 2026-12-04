/** La commande de reprise lue par `lireReponse` (`args` : la commande sans --fond, relancée détachée). */
export interface Reponse { id: string; texte: string; fond: boolean; args: string[] }
export function lireReponse(a: string[]): Reponse | null;
export function detacher(cwd: string, args: string[], id: string, mode: 'wx' | 'a'): string;
export function reprendreAuFond(cwd: string, rep: Reponse, fichier: string, occupant: { pid: number; role?: string } | null | undefined, out: (l: string) => void): { code: number; ligne: string };
