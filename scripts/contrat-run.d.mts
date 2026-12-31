type Exec = (args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }) => { stdout: string; code: number; erreur?: string };
type Lecture = { echec: string | null; resultat: string; cout: number };
export type PointLu = { texte: string; source: string; ou: string; citation: string };
export type Point = PointLu & { citation_verifiee?: boolean | null; publie?: boolean; n?: number; rendu?: unknown };
/** La demande et les champs figés de chaque point au lancement : le contrôle de fin les compare au contrat commité. */
/** `empreinte` et `commis` : contrat privé (L1322), l'empreinte de sa copie locale et ses points tels que commités. */
export type Instantane = { empreinte?: string; commis?: Partial<PointLu & { n: number }>[]; alertes?: string[]; demande: string; points: { n: number; texte: string; source: string; ou: string; citation: string }[] };
export type ContratLu = { lot: string; demande: string; points: Point[]; alertes: string[]; cout: number; prive?: boolean };
export type ContratEcrit = { instantane: Instantane; cout: number; texte: string };
export type Controle = { ok: boolean; manques: { n: unknown; texte: unknown; pourquoi: string }[]; detail: string };
type EtatContrat = { etat: string; detail: string; worktree: string; lot?: string; cible?: string; base?: string; contrat?: Instantane };
type PretsContrat<T> = { session: (prompt: string) => boolean; question: () => T | null; fin: () => T; out: (l: string) => void };

export const SUJET_CONTRAT: string;
export function fichierContrat(lot: string): string;
export { normaliser } from './contrat-prive.mjs';
export function promptContrat(demande: string, o?: { lot?: string; plan?: string; pieces?: string[] }): string;
export function lectureDe(texte: string): { points: PointLu[]; pieces_absentes: { document: string; citation: string }[] };
export function sourceDite(source: string, repo: string, pieces: string[]): string;
export function textesSources(repo: string, demande: string, plan: string | undefined, pieces: string[]): Map<string, string | null>;
export function verifierCitations<P extends PointLu>(points: P[], sources: Map<string, string | null>): (P & { citation_verifiee: boolean | null })[];
export function piecesManquantes(absentes: { document: string; citation: string }[], a: { repo: string; demande: string; plan?: string; pieces: string[] }):
  { document: string; citation: string }[];
export function nonCitees(demande: string, points: PointLu[]): string[];
export function contratAuCommit(cwd: string, lot: string, rev?: string): { contrat?: { demande?: string; empreinte?: string; points: Point[]; alertes?: string[] }; absent?: true; erreur?: string };
export function lireContrat(a: { repo: string; lot?: string; demande: string; pieces: string[]; modele: string; env?: NodeJS.ProcessEnv; lecteur?: Exec | null; exec?: unknown },
  o: { creer: (nom: 'claude', delai: number) => Exec; lire: (b: { stdout: string; code: number; erreur?: string }) => Lecture; lienHote: RegExp }): ContratLu | null;
export function consigneRendu(lot: string, prive?: boolean): string;
export function texteContrat(worktree: string, lot: string, instantane?: Instantane): string;
export function ecrireContrat(worktree: string, lu: ContratLu | null, out: (l: string) => void): ContratEcrit | null;
export function champsContrat(c: ContratEcrit | null): { contrat?: Instantane; cout_usd?: number };
export function texteDuBrief(c: ContratEcrit | null): string;
export function controleContrat(worktree: string, lot: string, instantane: Instantane, cible?: string): Controle;
export function arretSansRendu<T>(e: EtatContrat, p: PretsContrat<T>, sansCommit: boolean, fini: string): T | null;
export function contratAvantIntegration<T, B>(e: EtatContrat, p: PretsContrat<T>, b: B): B | T;
export function avecContrat(e: EtatContrat, prompt: string, sujet: string): string;
export function contratDeCorrection(e: { worktree: string; lot?: string; contrat?: Instantane }): string;
