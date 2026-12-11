/** La commande de reprise lue par `lireReponse` (`args` : la commande sans --fond, relancée détachée). */
export interface Reponse { id: string; texte: string; fond: boolean; args: string[] }
export function lireReponse(a: string[]): Reponse | null;
export function detacher(cwd: string, args: string[], id: string, mode: 'wx' | 'a'): string;
/** `v` : prendreVerrou (null quand pris, sinon le porteur vivant) et rendreVerrou de v2/src/verrou.ts ; écrit la reprise ou son refus, rend le code. */
export function reprendreAuFond(io: { cwd: string; out: (l: string) => void; err: (l: string) => void }, rep: Reponse, fichier: string,
  v: { prendreVerrou: (f: string, role: string) => { pid: number; role?: string } | null; rendreVerrou: (f: string) => void }): number;
