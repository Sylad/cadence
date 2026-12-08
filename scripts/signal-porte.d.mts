/** Ce que la sortie d'une commande dit quand elle a déjà rejoué elle-même un outil tué par un signal (scripts/analyse.mjs). */
export const DEJA_REJOUE: string;
/** Le code « 128 + n » d'un processus tué par le signal n (129 à 192, ou status null et signal), null sinon ou au délai dépassé. */
export function codeDeSignal(r: { status: number | null; signal?: NodeJS.Signals | null; error?: Error & { code?: string } }): number | null;
/** Le nom du signal d'un code 128 + n (« SIGTRAP » pour 133). */
export function nomDuSignal(code: number): string;
/** « code 133, SIGTRAP » */
export function signalDit(code: number): string;
/** Joue `jouer()` ; tuée par un signal et sans `deja(x)`, dite par `dire(code)` et rejouée une fois ; `signal` : le code de la dernière passe tuée, null sinon. */
export function rejouerSurSignal<T>(jouer: () => T, o: { code: (x: T) => number | null; dire: (code: number) => void; deja?: (x: T) => boolean }): { x: T; signal: number | null };
/** Un outil d'analyse joué par `jouer()` : tué par un signal, rejoué une fois (dit par `dire`) ; tué encore, lève une erreur qui porte `signal`. */
export function rejouerOutil<T extends { stderr?: string | null }>(jouer: () => T, outil: { name: string; command: string }, dire?: (ligne: string) => void): T;
/** Le refus d'un outil qui a levé : code 2, ou le code du signal qui l'a tué deux fois (L932). */
export function refusDErreur(e: Error & { signal?: number }): { code: number; texte: string };
