import type { VerifierConnexion } from './connexion-run.mjs';
/** Un run refusé au lancement pour son environnement : aucune session, ni worktree ni branche. */
export interface AvecPerimeAuLancement { perime_au_lancement?: true; /** Cause et commande de chaque problème, lues par --liste. */ perime?: { probleme: string; remede: string }[];
  /** L1061 : npm ci du lancement interrompu (Ctrl-C) ; `lancement` : état écrit pendant la vérification du lancement, avant la session. */
  interrompu_au_lancement?: true; lancement?: true;
  /** L1135 : les outils de la porte introuvables sur le PATH du run, cherchés à nouveau par la reprise quand la porte du worktree ne se lit pas (L1240). */ outils_absents?: string[] }
type Env = Record<string, string | undefined>;
/** L963 : `{ rouge }` quand npm ci refuse le package-lock.json changé par le lot contre `e.cible` : une porte rouge du lot. */
export function perimeDuRun(e: AvecPerimeAuLancement & { id: string; worktree: string; repo?: string; cible?: string }, out: (l: string) => void, env?: Env, commandes?: string[]):
  string | { rouge: string } | null;
/** L963 : avant la porte du run ; `r`, le refus du registre. `vieux` : environnement périmé ; `rouge` : porte rouge du lot (registre, verrou refusé par npm ci). */
export function environnementDuRun(e: AvecPerimeAuLancement & { id: string; worktree: string; repo?: string; cible?: string }, out: (l: string) => void, r: string | null, env?: Env,
  commandes?: string[]): { vieux: string | null; rouge: string | null };
export function perimeAuLancement(e: AvecPerimeAuLancement & { id: string; worktree: string; repo: string }, out: (l: string) => void, env?: Env, commandes?: string[]): string | null;
export function refuserAuLancement<E extends { id: string }>(e: E, detail: string, o: { retirer: (e: E) => void; sauver: (e: E) => E; out: (l: string) => void }): E;
export function refusReponse<E extends AvecPerimeAuLancement & { id: string; worktree: string; cible?: string; etat: string; detail: string }>(e: E, o?: { out: (l: string) => void; texte: string; sauver: (e: E) => E; fond?: boolean;
  /** L1307 : les --piece de la reprise ; où chercher la session (`refusDisparu`, reponse-revue.mjs), null quand un test la simule. */ pieces?: string[]; transcripts: Env | null }): void;
/** L922/t11 : `o.a`, les arguments du run (exec, connexion, out) ; une connexion de Claude Code perdue rend le run en état « connexion ». */
export function demarrerOuRefuser<E extends AvecPerimeAuLancement & { id: string; worktree: string; repo: string; fichier: string }>(e: E, o: {
  sauver: (e: E) => E; verrouiller: (e: E, role: 'lancement') => void; rendre: () => void; retirer: (e: E) => void; out: (l: string) => void;
  a?: { exec?: unknown; connexion?: VerifierConnexion; out: (l: string) => void };
  /** L1135 : les commandes de la porte, dont les outils sont cherchés sur le PATH du run avant la session. */ commandes?: string[];
}): E | null;
/** Revue du 10-12 : le refus d'un run dont le verrou est tenu sans session (rôle `lancement` ou `reprise`), null pour un autre porteur. */
export function refusTenuSansSession(id: string, p: { pid: number; role?: string } | null | undefined): string | null;
export function refusTenuSansSession(id: string, p: { pid: number; role?: string } | null | undefined, sinon: string): string;
/** Revue du 11-12 : l'état relu juste avant sa ligne de --liste ; « en-cours » sans porteur est relu une fois avant d'être dit interrompu. */
export function etatFrais<E extends { etat: string }>(fichier: string, lire: (f: string) => E, occupant: (f: string) => unknown): { e: E; vu: E['etat'] | 'interrompu' };
/** Les états d'un run qui vit ou se reprend, que --clore refuse tant que sa tête n'est pas sur la cible. */
export const REPRENABLES: string[];
/** Revue du 11-12 : le geste d'un run arrêté sans session (que --reponse refuse), null s'il se reprend ; `mort` : aucun processus ne le tient. */
export function gesteSansSession(e: AvecPerimeAuLancement & { id: string }, mort: boolean): string | null;
export function listePerimeAuLancement(e: AvecPerimeAuLancement & { etat: string }): string | null;
export function perimeALaReprise(e: AvecPerimeAuLancement & { id: string; worktree: string; repo?: string; cible?: string; etat: string },out: (l: string) => void, texte: string, env?: Env, suite?: { fond?: boolean; pieces?: string[] }): string | null;
/** L1061 : la commande d'une reprise, réponse entre apostrophes pour le shell, --piece (L1307) et --fond gardés. */
export function commandeReprise(id: string, texte: string, fond?: boolean, pieces?: string[]): string;
/** Revue du 11-12 : l'état vu par --clore sous le verrou du run ; `p` null : le verrou est à --clore, « en-cours » est interrompu. */
export function vuSousVerrou<E extends { etat: string }, V extends string>(e: E, p: unknown, etatVu: (e: E) => V): V | 'interrompu';
export function vuReprise(e: { lancement?: true }, vu: string): string;
export function repriseListe(e: { id: string; lancement?: true; clos?: object }, vu: string): { interrompu: boolean; note: string };
/** L1061 : sans `perime` (état écrit avant L1057 r1), les problèmes sont relus dans `detail`. */
export function lignesListePerime(e: AvecPerimeAuLancement & { etat: string; detail?: string }): string[];
/** La sortie de porte rouge d'un verrou du lot que npm ci refuse (L963). */
export function rougeDuVerrou(x: { probleme: string }): string;
