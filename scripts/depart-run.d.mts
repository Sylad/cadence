/** Ce qu'un lancement dit de lui : `modeleRaison`, d'où vient `modele` ; `id`, celui que le lanceur --fond a choisi. */
interface Lancement {
  id?: string; repo: string; demande: string; lot?: string; lots?: string[]; modele?: string; modeleRaison?: string; raf?: string; journal?: string; out: (l: string) => void;
}
/** Ce que v2/src/run/run.ts prête : le chemin du worktree, le départ du lot, le modèle choisi, l'écriture de l'état. */
export interface OutilsDepart<E, D extends { rendu?: boolean }> {
  cheminWorktree: (repo: string, runs: string, nom: string) => string;
  departDuLot: (choisi: { modele: string; raison: string }, lot: string | undefined, l: { dossier: string; repo: string; id: string; raf: string; plafond: number | null }) => D;
  modeleRun: (option?: string, env?: string) => string;
  sauver: (e: E) => E;
}
export function nouvelIdRun(pid?: number, quand?: Date): string;
/** `rendu` : l'état plafond-cout écrit et dit quand le lot est au plafond de coût (L971), null sinon. */
export function departRun<E, D extends { rendu?: boolean }>(a: Lancement, l: { choisi: string; repo: string; cible: string }, o: OutilsDepart<E, D>):
  { id: string; runs: string; worktree: string; plafond: number | null; depart: D; rendu: E | null };
export function rendreAuPlafond<E, D extends { rendu?: boolean }>(a: Lancement, o: OutilsDepart<E, D>): E | null;
/** `cadence run … --fond` : au plafond de coût du lot, `fin(rendu)` au terminal et rien n'est détaché (L1234) ; sinon détaché, 0. */
export function lancerAuFond<E, D extends { rendu?: boolean }, S>(a: Lancement & { args: string[]; idFond: string; notes?: string[] }, o: OutilsDepart<E, D>,
  fin: (e: E, out: (l: string) => void, suivant?: S) => number, suivant?: S): number;
