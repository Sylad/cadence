/** La branche posée par un run rendu refus-integration (L1114) : son nom et le commit qu'il y a écrit. */
export interface BrancheLot { nom: string; sha: string }
/** Ce que la branche du lot lit d'un état de `cadence run` (sous-ensemble de `Etat`, v2/src/run/run.ts) ; `branche_lot` est gardé dans son JSON. */
export interface RunGarde { repo: string; id: string; lot?: string; cible: string; base: string; branche: string; branche_lot?: BrancheLot }
/** `run/<lot>`, le lot réduit à [A-Za-z0-9_.-], vérifié par git ; null quand git le refuse. */
export function nomBrancheLot(repo: string, lot: string): string | null;
/** Pose `tete` sur `run/<lot>`, sinon `run/<lot>-<id>`, par compare-and-swap, sans jamais déplacer un autre travail ; null : aucun nom posé. */
export function poserBrancheLot(e: RunGarde, tete: string): BrancheLot | null;
/** Pose ou remet à jour `e.branche_lot` et rend la ligne de fin qui nomme la branche des commits ; null sans commit hors de la cible. */
export function garderCommits(e: RunGarde, tete: string): string | null;
/** Les lignes de fin d'un run non intégré : la branche des commits d'un refus d'intégration, puis le worktree gardé. */
export function lignesNonIntegre(e: RunGarde & { etat: string; tete?: string; worktree: string; fichier: string }): string[];
/** Les références d'un run intégré : prune des worktrees, sa branche, et la branche du lot si elle est encore la sienne. */
export function retirerRefs(e: RunGarde): void;
/** L'id d'un nouveau run : `idA(t)` à la première seconde depuis `t` (maintenant) dont l'id n'est ni déjà donné par ce processus ni le nom d'une branche `cadence/run-<id>`. */
export function idRunLibre(repo: string, idA: (t: number) => string, t?: number): string;
/** L1235 : `f()`, et sur un refus `defaire()` avant de relever. */
export function ouDefaire<T>(f: () => T, defaire: () => void): T;
