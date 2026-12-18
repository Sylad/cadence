/** L1236 : chaque fichier que le worktree ne commite pas (modifié, indexé, supprimé, non suivi), hors plan en attente et base de formatage non suivie,
 * avec son code de git status et l'empreinte de son contenu ; null si git ne répond pas. */
export function etatArbre(worktree: string): Map<string, string> | null;
/** Les fichiers non commités laissés par le passage de session : nouveaux ou changés depuis `avant`, plus ceux de `deja` encore non commités ; null si git ne répond pas. */
export function fichiersLaisses(worktree: string, avant: Map<string, string> | null, deja?: string[]): string[] | null;
/** Le dernier message de la session hors de ce qui suit son rapport, borné ; vide si elle n'a rien dit. */
export function dernierMot(messages: { texte: string; apres?: true }[] | undefined): string;
/** Le détail d'un run rendu « sans-commit » après un passage de session ; null quand le run peut continuer (commits et rien laissé, ou arbre illisible). */
export function detailSansCommit(p: { commits: number; laisses: string[] | null; mot: string; quoi?: string }): string | null;
/** Le détail d'un run rendu « conflit » quand git refuse le rebase sans aucun fichier en conflit. */
export function detailRebaseRefuse(cible: string, sortie: string | undefined): string;
interface EtatPassage { worktree: string; base: string; laisses?: string[]; etat: string; detail: string }
/** Au début d'un passage de session (pas à une bascule ni à une reprise d'API) : l'arbre tel qu'il est, aucun mot encore. */
export function noterDebutPassage(e: EtatPassage): void;
/** Après chaque session du passage : son dernier mot. */
export function noterMotDuPassage(e: EtatPassage, messages: { texte: string; apres?: true }[] | undefined): void;
/** Vrai, et `e` rendu « sans-commit », si la branche n'a aucun commit ou si le passage laisse des fichiers non commités. */
export function sansCommit(e: EtatPassage, quoi?: string): boolean;
/** Joue `session` (bascule de modèle, reprise d'API) comme la suite du passage en cours : son début ne reprend pas l'arbre. */
export function memePassage<T>(e: EtatPassage, session: () => T): T;
/** Rebase échoué sans fichier en conflit : vrai, rebase annulé et `e` rendu « conflit » avec ce que git a dit ; faux s'il y a des fichiers à résoudre. */
export function refusSansConflit(e: { worktree: string; cible: string; etat: string; detail: string }, rb: { stdout?: string | null; stderr?: string | null },
  fichiers: string[], out: (l: string) => void): boolean;
