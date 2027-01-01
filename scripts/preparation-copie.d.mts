/** L1377 : porte.gate.install telle qu'elle a été jouée dans une copie ; `cause` : pourquoi elle a échoué. */
export interface Preparation { commande: string; cause?: string }
/** Ce que l'état d'un run en garde, d'une porte à l'autre. */
export interface AvecPreparation { preparation?: Preparation }
export function sansOutil(codes: number[]): boolean;
export function preparerCopie(o: { qui: string; racine: string; principal: string; commande: string; out: (l: string) => void },
  jouer: (commande: string) => Promise<{ code: number; output: string }>): Promise<Preparation>;
export function preparerRun(e: AvecPreparation & { worktree: string; repo: string }, out: (l: string) => void, delaiMs?: number): void;
export function ligneSansOutil(preparation: Preparation | undefined, codes: number[]): string | null;
export function rougeSansOutil(e: AvecPreparation & { id: string }, code: number | null | undefined, out: (l: string) => void): string | null;
