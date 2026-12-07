/** L'escalade vers Fable refusée au plafond de coût du lot ; `au_lancement` : aucune session lancée ; `rouge` : la porte rouge à corriger. */
export interface Plafond { cumul_usd: number; plafond_usd: number; runs: number; escalade: string; au_lancement?: true; rouge?: string }
/** Ce que ce module lit et écrit d'un état de run (sous-ensemble de `Etat`, v2/src/run/run.ts). */
interface EtatPlafond {
  id: string; lot?: string; etat: string; detail: string; cout_usd: number; modele?: string; modele_raison?: string;
  corrections?: { rouge: string }[]; plafond?: Plafond; plafond_escalade?: number | null;
}
interface DepartPlafond { raison: string; correctionRevue: boolean; correctionsAvant: number; revue?: unknown; plafond?: Plafond; rendu?: boolean }
export function plafondDuDepot(dossier: string): number | null;
export function coutDuLot(runs: { cout_usd?: unknown }[], courant?: number): number;
export function plafondAtteint(plafond: number | null | undefined, runs: { cout_usd?: unknown }[], courant: number, escalade: string): Plafond | null;
export function lignePlafond(id: string, lot: string | undefined, p: Plafond): string;
export function departAuPlafond<C extends { modele: string; raison: string }, D extends object>(choisi: C, escalade: string | null, d: D,
  o: { plafond: number | null; runs: { cout_usd?: unknown }[]; erreur?: string }): C & D & { plafond?: Plafond; rendu?: boolean };
export function champsDepart<R>(d: DepartPlafond & { revue?: R; revueUx?: R }, plafond: number | null): {
  modele_raison: string; correction_revue?: true; corrections_avant?: number; revue?: R; revue_ux?: R; plafond_escalade: number | null; plafond?: Plafond };
export function correctionAuPlafond(e: EtatPlafond, rouge: string, out: (l: string) => void,
  o: { numero: number; passe: number; parLead: boolean; runs: () => { cout_usd?: unknown }[] }): boolean;
export function renduAuLancement<E>(r: { id: string; fichier: string; lot?: string; [champ: string]: unknown }, depart: DepartPlafond, o: { sauver: (e: E) => E; out: (l: string) => void }): E;
export function rougeARepondre(e: EtatPlafond): string | undefined;
export function listePlafond(e: { etat: string; plafond?: Plafond }): string | null;
