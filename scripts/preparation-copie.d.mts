/** L1377 : porte.gate.install telle qu'elle a été jouée dans une copie ; `cause` : pourquoi elle a échoué. */
export interface Preparation { commande: string; cause?: string }
/** Ce que l'état d'un run en garde, d'une porte à l'autre. */
export interface AvecPreparation { preparation?: Preparation }
export function sansOutil(codes: number[]): boolean;
export function preparerCopie(o: { qui: string; racine: string; principal: string; commande: string | undefined; out: (l: string) => void },
  jouer: (commande: string) => Promise<{ code: number; output: string }>): Promise<Preparation | undefined>;
export function preparerRun(e: AvecPreparation & { worktree: string; repo: string }, out: (l: string) => void, o: { refus?: string | null; cmds: string[]; delaiMs?: number }): void;
export function ligneSansOutil(preparation: Preparation | undefined, codes: number[]): string | null;
/** Une porte de run : ce qu'elle rend, `signal` posé quand aucune correction n'est à ouvrir, et ce qui interdit de noter son verdict. */
export interface PorteRendue { ok: boolean; sortie: string; signal?: number }
export function rendrePorte(e: AvecPreparation & { id: string }, p: PorteRendue & { code?: number | null }, excuses: string[], out: (l: string) => void): { rendu: PorteRendue; excuses: string[] };
