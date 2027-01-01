/** `dossier` et `ecarts` : un node_modules en retard sur son package-lock.json (le dossier, absolu, et le nombre d'écarts). */
export interface Perime { probleme: string; remede: string; dossier?: string; ecarts?: number;
  /** L963 : le package-lock.json changé par le lot contre cette référence, node_modules venu d'ailleurs. */ verrou?: string;
  /** L963 : npm ci a refusé le verrou changé par le lot (désaccord avec package.json, version introuvable) : la CI échouera pareil. */ verrouRefuse?: true;
  /** L1061 : npm ci arrêté par un signal (Ctrl-C, kill), joué au lancement ou à la reprise d'un run. */ interrompu?: true }
/** Un npm ci joué par la porte. */
export interface Remis { dossier: string; ecarts: number; ms: number }
export function remettreANiveau(o: { qui: string; racine: string; env?: Record<string, string | undefined>; node?: string | null; arbre?: string; out?: (ligne: string) => void;
  lancer?: (dossier: string, env: Record<string, string | undefined>) => { code: number; sortie: string; interrompu?: true }; par?: string; nodeDAbord?: boolean;
  /** L1061 : ce qu'on attend (ms, 10 s par défaut) du garde d'un npm ci encore vivant dans un dossier avant d'y toucher. */ attenteGardeMs?: number;
  /** L963 : la référence git du lot (cible du run, origin/main) ; un package-lock.json changé contre elle fait jouer npm ci. */ reference?: string | null;
  /** L1239 : l'arbre dont les node_modules donnent sa cible vivante à un lien file: que npm ci repose mort (`arbre` par défaut). */ principal?: string }): { problemes: Perime[]; remis: Remis[]; lignes: string[] };
export const JOUER_QUAND_MEME: string;
/** L1061 : la marque (pid) du garde qui joue npm ci dans `dossier` (scripts/npm-ci-garde.mjs), hors du dossier. */
export function marqueGarde(dossier: string): string;
/** Le script du garde (L1377 : lu aussi par preparation-copie.mjs), et l'attente d'un garde encore vivant dans `dirs`, dont la marque est retirée. */
export const GARDE: string;
export function attendreLesGardes(dirs: string[], delaiMs?: number): void;
/** Le nom, dans le dossier, du node_modules mis de côté pendant le npm ci de la porte. */
export const MIS_DE_COTE: string;
export function ecartsLockfile(dossier: string, o?: { apresCi?: boolean }): string[];
export function satisfait(version: string, plage: string): boolean | null;
export function nodeDuPath(env?: Record<string, string | undefined>): string | null;
/** `arbre` : le dossier que nomment les remises à niveau (l'arbre principal d'une copie jetable), `racine` par défaut. */
export function environnementPerime(racine: string, env?: Record<string, string | undefined>, node?: string | null, o?: { arbre?: string; reference?: string | null }): Perime[];
export function lignesPerime(qui: string, problemes: Perime[]): string[];
export function ignorerPerime(env?: Record<string, string | undefined>): boolean;
