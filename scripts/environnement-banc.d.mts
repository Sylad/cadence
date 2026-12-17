export const SUIVIES: RegExp;
export const CLES: string[];
export function reglagesClaude(env: NodeJS.ProcessEnv, reglagesBras?: string): Record<string, string>;
export const VARIABLE_FENETRE: string;
export const FENETRE_BANC: string;
export const CLE_FENETRE: string;
export function avecFenetre<T extends Record<string, unknown>>(reglages: T): T & { env: Record<string, unknown> };
export function fenetreDesArgs(args: string[]): string | null;
export function reglageFenetre(args: string[]): Record<string, string>;
export function avecOption(args: string[], option: string): string[];
export function fenetreDe(reglages: Record<string, string>): { valeur: string; source: string };
export const VERSION_MIN_BANC: string;
export function versionAuMoins(v: string, min?: string): boolean;
export function refusVersion(v: string): string | null;
export interface Travail { session_id?: string; subtype?: string; is_error?: boolean; result?: string; api_error_status?: number | null }
export function ecritParLeModele(stdout: string, texte: string | undefined): boolean;
export function echecDuTravail(travail: Travail, stdout: string): string | null;
export function lireSortie(stdout: string | null | undefined, status: number | null): { json: (Travail & Record<string, unknown>) | null; echec: string | null };
export interface Hook { source: string; evenement: string; matcher: string; commande: string }
export interface CompteHook { appels: number; incomplets: number; sessions: number; sessions_appel: number; chargees: number }
/** Le relevé des hooks de cadence d'un bras : sessions lancées, sessions sans system/init, et chaque hook par nom ; `aiguillees` (revue L1183) : sessions
 * d'un bras aiguillé qui ont reçu des hooks de leurs réglages. Présent, même à 0, pour un bras aiguillé (`releveVide(true)`, gardé par `ajouterHooks`) ;
 * absent pour un bras non aiguillé et dans un relevé d'avant. La fiche n'écrit « donné … (aiguillage) » que si `aiguillees` = `sessions`.
 * `commandes` (revue L1183) : par nom de hook compté sans empreinte, l'empreinte de sa seule commande ; une seconde commande de même nom, dans une autre
 * session ou un autre banc, donne deux noms « nom #empreinte » et retire l'entrée (absent d'un relevé d'avant, et tant qu'aucun hook n'est compté). */
export interface ReleveHooks { sessions: number; sans_init: number; aiguillees?: number; commandes?: Record<string, string>; hooks: Record<string, CompteHook> }
export const VARIABLE_ADMIN: string;
export function releveVide(aiguille?: boolean): ReleveHooks;
export function hooksDeclares(fichier: string, source: string): Hook[];
export function hooksDuBras(args: string[], clone: string, env?: NodeJS.ProcessEnv): Hook[];
export function nomHook(h: Hook): string;
export function accepte(h: Hook, evenement: string, nom: string): boolean;
export function compterHooks(releve: ReleveHooks, declares: Hook[], stdout: string): ReleveHooks;
export function ajouterHooks(releve: ReleveHooks | undefined, autre: ReleveHooks | undefined): ReleveHooks | undefined;
/** L1184 : les causes qui rendent le relevé d'un bras invalide comme instrument du banc (vide : valide). */
export function hooksInvalides(releve: ReleveHooks): string[];
export function ligneHooks(bras: string, releve: ReleveHooks | undefined): string;
export function lignesEnvironnement(e: { claude_code: string; bras: Record<string, { versions: string[]; reglages: Record<string, string>; hooks?: ReleveHooks }> }): string[];
