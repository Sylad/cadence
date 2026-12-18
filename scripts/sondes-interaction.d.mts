// Déclaration de scripts/sondes-interaction.mjs pour les tests TypeScript.
import type { EtatSession, ResumeSession } from './sondes-options.mjs';
import type { Geometrie } from './sondes-geometrie.mjs';
export interface Options {
  seuil: number; max: number; parListe: number; attente: number; charge: number; repos: number; largeur: number; hauteur: number;
  url?: string; rendu?: 'gpu' | 'logiciel'; attendus?: string; route?: string; json?: string; captures?: string; sansBalayage?: boolean; barres?: boolean;
  /** --storage-state (issue #85) : le chemin donné, l'état lu (lireEtatSession) et son résumé sans valeurs. */
  storageState?: string; etatSession?: EtatSession; session?: ResumeSession;
}
export interface Region { distance: number; cote: 'au-dessus' | 'en dessous' | 'à côté'; region: string; texte: string }
export interface Ecriture { voie: string; cible: string; detail: string; ou?: string }
export interface Mesure {
  nonMesure?: string; connecte?: boolean; remplace?: boolean; sautMax?: number | null; sautFinal?: number | null; vers?: string; ecritures?: Ecriture[];
  defilement?: Array<{ cible: string; dx: number; dy: number }>;
  regions?: { proche: Region | null; dessus: Region | null; horsVue: boolean; nombre: number } | null;
  etatChange?: boolean; navigation?: boolean;
  /** L1006 : l'élément cliqué est caché à la fin (un bouton qui referme son menu) : saut suivi tant qu'il était visible, pas de saut final. */
  cache?: boolean;
  dialogue?: { nom: string; focusDedans: boolean } | null;
  echap?: { ferme: boolean; focusRendu: boolean } | null;
}
export interface Constat { type: 'saut' | 'defilement' | 'hors-vue' | 'focus' | 'echap' | 'focus-rendu' | 'chevauchement' | 'contour'; valeur: number; texte: string }
export interface Controle { id: string; nom: string; role: 'bascule' | 'bouton'; liste: boolean; mesure: Mesure; retour?: Mesure; constats: Constat[]; capture?: string; revelePar?: string }
export interface Pas { etape: string; nom?: string; mesure?: Mesure; nonMesure?: string; constats: Constat[]; capture?: string }
export interface Rapport {
  url: string; largeur: number; hauteur: number; seuil: number; date: string; rendu?: 'gpu' | 'logiciel'; barres?: boolean;
  repos: Array<{ cible: string; dx: number; dy: number }>;
  /** L1252 : la géométrie au repos (chevauchements, contours, groupes). */
  geometrie?: Geometrie;
  controles: Controle[]; parcours: Array<{ nom: string; pas: Pas[] }>; ecrituresBloquees: number;
  couverts?: Array<{ nom: string; role: 'bascule' | 'bouton'; liste: boolean }>; ecritures?: Ecriture[];
  /** L1006 : contrôles apparus au clic d'un ouvreur (menu) que la limite --max a laissés, par ouvreur. */
  nonBalayes?: Array<{ nom: string; nombre: number }>;
  /** Issue #85 : la session chargée (comptes seulement), le nombre d'ouvertures de la page et celles qui ont abouti ailleurs que l'URL demandée. */
  session?: ResumeSession; ouvertures?: number; redirections?: Array<{ vers: string; fois: number; connexion: boolean }>;
  workers?: Array<{ type: string; url: string }>; nonGardes?: string[]; fenetres?: string[]; coupees?: Array<{ nom: string; fois: number }>; erreursCoupees?: string[];
}
export type Etape = { type: 'cliquer'; sel: string; n: number } | { type: 'attendre'; ms: number } | { type: 'touche'; touche: string };
export interface Parcours { nom: string; etapes: Etape[] }
export interface Io { cwd: string; env: NodeJS.ProcessEnv; out: (l: string) => void; err: (l: string) => void }
export interface Navigateur { navigateur: unknown; chemin: string; rendu: 'gpu' | 'logiciel'; barres: boolean; gardeErreur?: string; fermer: () => Promise<void> }

export { DEFAUTS, lireEtatSession, lireOptions } from './sondes-options.mjs';
export function lireParcours(texte: string, route: string): Parcours[];
export function lireEtapes(texte: string, ou: string): Etape[];
export function cheminsPlaywright(env: Record<string, string | undefined>, cwd: string, processus: string[], caches: string[]): string[];
export function essaisDeLancement<M extends { chemin: string }>(modules: M[]): Array<M & { opts: { channel?: 'chrome' } }>;
export function lancerNavigateur(env: Record<string, string | undefined>, cwd: string, o?: { barres?: boolean }): Promise<Navigateur | null>;
export function constatsClic(m: Mesure | null | undefined, seuil: number): Constat[];
export function sonder(navigateur: unknown, url: string, o: Options, parcours: Parcours[]): Promise<Rapport>;
export function tousLesConstats(r: Rapport): Array<Constat & { ou: string }>;
export function nonMesures(r: Rapport): string[];
/** Issue #85 (L1212) : où une ouverture de la page demandée a abouti (même page, page de connexion, ailleurs). */
export function classerOuverture(demandee: string, vers: string, motDePasse?: boolean): 'meme' | 'connexion' | 'ailleurs';
export function clicsMesures(r: Rapport): number;
/** Issue #85 (L1212) : l'erreur de newContext attribuée au fichier de --storage-state, ou undefined quand elle ne parle pas de l'état. */
export function refusDuNavigateur(o: Partial<Options>, e: unknown): Error | undefined;
export function codeSortie(r: Rapport): 0 | 1 | 2 | 3 | 4;
export function formater(r: Rapport): string;
export function main(argv: string[], io: Io): Promise<number>;
