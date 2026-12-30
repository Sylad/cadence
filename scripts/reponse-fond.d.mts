/** La commande de reprise lue par `lireReponse` (`args` : la commande sans --fond, relancée détachée). */
export interface Reponse { id: string; texte: string; pieces: string[]; fond: boolean; args: string[] }
export function lireReponse(a: string[]): Reponse | null;
export function detacher(cwd: string, args: string[], id: string, mode: 'wx' | 'a'): string;
/** `v` : prendreVerrou (null quand pris, sinon le porteur vivant), rendreVerrou et occupantVivant de v2/src/verrou.ts ; écrit la reprise ou son
 * refus, rend le code. `delaiMs` : ce qu'on attend du run détaché pour reprendre le verrou (20 s par défaut). */
export function reprendreAuFond(io: { cwd: string; out: (l: string) => void; err: (l: string) => void }, rep: Reponse, fichier: string,
  v: { prendreVerrou: (f: string, role: string) => { pid: number; role?: string } | null; rendreVerrou: (f: string) => void; occupantVivant: (f: string) => { pid: number } | null },
  delaiMs?: number): number;
/** Le porteur d'un verrou de run (v2/src/verrou.ts). */
interface PorteurDeVerrou { pid: number; start?: string; role: string; depuis: string }
/** Change le rôle du verrou s'il est à ce processus, d'un coup (fichier complet puis rename). */
export function roleVerrou(f: string, role: string): void;
/** Retire le verrou s'il est à ce processus, par un rename qui saisit le fichier en place (remis s'il n'est pas le sien) ; `apresLecture` : tests. */
export function rendreVerrou(f: string, apresLecture?: () => void): void;
/** Devant le porteur vivant `p` : null quand `p` est la reprise --fond qui a détaché ce processus (le verrou passe à `moi`), sinon `p`. */
export function prendreAuRelais<P extends PorteurDeVerrou>(f: string, p: P, moi: PorteurDeVerrou, env?: Record<string, string | undefined>): P | null;
/** `f(p)` sous le verrou du run d'état `fichier`, pris au rôle `role` ; `p` : le porteur vivant qui le tient déjà, null quand il est pris. */
export function sousVerrou<P, R>(fichier: string, role: string, v: { prendreVerrou: (f: string, role: string) => P | null; rendreVerrou: (f: string) => void }, f: (p: P | null) => R): R;
