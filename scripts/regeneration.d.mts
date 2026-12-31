export interface Regenere { command: string; dir: string }
export const TRAILER_REGENERATION: string;
export const TRAILER_GEL: string;
export function lireRegeneration(valeur: unknown, fichier: string): Regenere[];
export interface SessionRun { parentClaudeMd: boolean; userClaudeMd: boolean; keepAgents: string[]; keepSkills: string[]; keepMcpServers: string[];
  /** L1312 : outils gardés en plus de ceux de toute session (scripts/chargement-session.mjs). */ keepTools: string[];
  /** L938 : null, le défaut de Claude Code. */ bashOutputMax: number | null; compactWindow: number | null; freshFix: boolean }
export function lireSessionRun(valeur: unknown, fichier: string): SessionRun;
export const FICHIERS_UNION: string[];
export function lireUnion(valeur: unknown, fichier: string): string[];
export const PLAFOND_ESCALADE_DEFAUT: number;
export function lirePlafondEscalade(valeur: unknown, fichier: string): number | null;
export const SEUIL_COMPACTAGE_DEFAUT: number;
export function lireSeuilCompactage(valeur: unknown, fichier: string): number | null;
export function plafondMemoireDefaut(totale?: number): string;
export function lirePlafondMemoire(valeur: unknown, fichier: string, totale?: number): string | null;
/** L947 : `run.loop`, la boucle revue → correction → verdicts → livraison et QA de cadence run ; null : aucune boucle. */
export interface BoucleRun { passes: number; deliver: boolean }
export const PASSES_BOUCLE_MAX: number;
export function lireBoucle(valeur: unknown, fichier: string): BoucleRun | null;
/** L1116 : `run.links`, les dossiers non suivis de l'arbre principal liés (lien symbolique) dans le worktree d'un run. */
export function lireLiens(valeur: unknown, fichier: string): string[];
/** L1322 : `run.privateContract`, le contrat du lot commité sans la demande ni ses citations ; false sans la clé. */
export function lireContratPrive(valeur: unknown, fichier: string): boolean;
