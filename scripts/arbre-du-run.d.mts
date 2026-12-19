/** L1236 : chaque fichier que le worktree ne commite pas (modifié, indexé, supprimé, non suivi), hors plan en attente et base de formatage non suivie,
 * avec son code de git status et l'empreinte de son contenu ; null si git ne répond pas. */
export function etatArbre(worktree: string): Map<string, string> | null;
/** Les fichiers non commités laissés par le passage de session : nouveaux ou changés depuis `avant` (null : tous) ; null si git ne répond pas. */
export function fichiersLaisses(worktree: string, avant: Map<string, string> | null): string[] | null;
/** Le dernier message de la session hors de ce qui suit son rapport, borné ; vide si elle n'a rien dit. */
export function dernierMot(messages: { texte: string; apres?: true }[] | undefined): string;
/** Le détail d'un run rendu « sans-commit » après un passage de session ; null quand le run peut continuer (commits et rien laissé, ou arbre illisible). */
export function detailSansCommit(p: { commits: number; laisses: string[] | null; mot: string; quoi?: string }): string | null;
/** Le détail d'un run rendu « conflit » quand git refuse le rebase sans aucun fichier en conflit. */
export function detailRebaseRefuse(cible: string, sortie: string | undefined): string;
interface EtatPassage { worktree: string; base: string; laisses?: string[]; arbre_reference?: [string, string][] | null; etat: string; detail: string }
/** Au début de chaque session : aucun mot encore ; l'arbre de référence n'est pris que s'il n'y en a pas (revue de L1236 : gardé dans l'état). */
export function noterDebutPassage(e: EtatPassage): void;
/** Après chaque porte jouée : l'arbre tel que la porte le laisse devient la référence. */
export function reprendreReference(e: EtatPassage): void;
/** Après chaque session du passage : son dernier mot. */
export function noterMotDuPassage(e: EtatPassage, messages: { texte: string; apres?: true }[] | undefined): void;
/** Vrai, et `e` rendu « sans-commit », si la branche n'a aucun commit ou si des fichiers non commités sont nouveaux ou changés depuis l'arbre de référence. */
export function sansCommit(e: EtatPassage, quoi?: string): boolean;
/** Ce que la salle et l'inspection disent d'un run « sans-commit », lu dans son détail (revue de L1236). */
export function causeSansCommit(detail: string | undefined): { laisse: boolean; raison: string };
/** Rebase échoué sans fichier en conflit : vrai, rebase annulé et `e` rendu « conflit » avec ce que git a dit ; faux s'il y a des fichiers à résoudre. */
export function refusSansConflit(e: { worktree: string; cible: string; etat: string; detail: string }, rb: { stdout?: string | null; stderr?: string | null },
  fichiers: string[], out: (l: string) => void): boolean;
/** Le nom du passage d'une session de ce sujet quand le run la contrôle (passe de revue de la boucle, reprise du contrat) ; undefined sinon (QA). */
export function quoiDuPassage(sujet: string): string | undefined;
