/** Trailer du commit de gel d'un run (`Cadence-Run-Gel: <id>`), retiré avant un rebase comme un commit de régénération. */
export const TRAILER_GEL: string;
/** Au détail d'un run intégré : la ligne qui nomme ses commits de gel (aucune sans commit). */
export function lignesGelCommite(commits: string[]): string[];
/** Avant la porte d'un run : gèle la base de formatage à la mesure du départ et la commite seule ; rend les lignes à dire au journal (L1070/t1). */
export function commiterLeGel(p: { worktree: string; cible: string; cmds: string[]; lot?: string; id: string }): string[];
/** Avant un rebase sur `cible` : met de côté les bases de formatage non suivies que la cible porte déjà (L1076) ; rend les lignes à dire au journal. */
export function retirerGelsNonSuivis(worktree: string, cible: string): string[];
/** Hors d'un rebase en cours : rend les bases mises de côté dont le rebase n'a pas abouti (HEAD ne descend pas du sha visé), oublie les autres (L1076, revue r2) ; retrouve aussi la base laissée à côté de sa place par un arrêt en EXDEV. À appeler avant chaque session du run (revue r3). */
export function rendreGelsDeCote(worktree: string): string[];
/** Abandonne un rebase en cours, puis rend les bases mises de côté (`rendreGelsDeCote`, L1076) ; rend les lignes à dire au journal. */
export function abandonnerRebase(worktree: string): string[];
/** La base de formatage d'un projet (`.cadence/analyse/format-<outil>.json`) ; non suivie, la porte l'écrit elle-même (L1076, L1236 : hors des fichiers laissés par la session). */
export const BASE_FORMAT: RegExp;
