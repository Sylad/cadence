/** Trailer du commit de gel d'un run (`Cadence-Run-Gel: <id>`), retiré avant un rebase comme un commit de régénération. */
export const TRAILER_GEL: string;
/** Au détail d'un run intégré : la ligne qui nomme ses commits de gel (aucune sans commit). */
export function lignesGelCommite(commits: string[]): string[];
/** Avant la porte d'un run : gèle la base de formatage à la mesure du départ et la commite seule ; rend les lignes à dire au journal (L1070/t1). */
export function commiterLeGel(p: { worktree: string; cible: string; cmds: string[]; lot?: string; id: string }): string[];
/** Avant un rebase sur `cible` : retire les bases de formatage non suivies que la cible porte déjà (L1076) ; rend les lignes à dire au journal. */
export function retirerGelsNonSuivis(worktree: string, cible: string): string[];
