/** L1377 : porte.gate.install telle qu'elle a été jouée dans une copie ; `cause` : pourquoi elle a échoué. */
export interface Preparation { commande: string; cause?: string; /** elle est partie d'une copie des dépendances déjà là */ reprises?: boolean; /** ce qu'elle a installé (run) : changée ou oubliée, elle est rejouée */ empreinte?: string; /** l'arbre des sources d'où elle a construit (run) : changé, elle est rejouée */ arbre?: string }
/** Ce que l'état d'un run en garde, d'une porte à l'autre. */
export interface AvecPreparation { preparation?: Preparation }
export function sansOutil(codes: number[]): boolean;
/** `code`, ou 127 quand la sortie d'une commande sortie en 1 dit toutes ses suites rouges en code 127. */
export function codeDeSortieJuge(code: number | null, sortie: string): number | null;
export function preparerCopie(o: { qui: string; racine: string; principal: string; commande: string | undefined; out: (l: string) => void },
  jouer: (commande: string) => Promise<{ code: number; output: string }>): Promise<Preparation | undefined>;
export function preparerRun(e: AvecPreparation & { worktree: string; repo: string }, out: (l: string) => void, o: { refus?: string | null; cmds: string[]; delaiMs?: number }): void;
/** Après une coupure pendant l'installation : les dépendances d'avant remises dans la copie ; rend les fichiers suivis remis au commit, ceux que la commande
 * avait écrits. `out` nomme les autres fichiers suivis changés, gardés. */
export function remettreDependances(racine: string, out?: (l: string) => void): string[];
export function ligneSansOutil(preparation: Preparation | undefined, codes: number[], sorties?: string[]): string | null;
/** Une porte de run : ce qu'elle rend, `signal` posé quand aucune correction n'est à ouvrir, et ce qui interdit de noter son verdict. */
export interface PorteRendue { ok: boolean; sortie: string; signal?: number }
export function excuserSansOutil(e: AvecPreparation & { id: string }, p: PorteRendue & { code?: number | null }, excuses: string[], out: (l: string) => void): { rendu: PorteRendue; excuses: string[] };
