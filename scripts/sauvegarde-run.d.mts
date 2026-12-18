/** L1227 : le commit de sauvegarde d'une session de cadence run arrêtée ou sur le point de l'être. */
export function refSauvegarde(lot: string | undefined): string;
export function messageSauvegarde(lot: string | undefined, moment: string): string;
export function sauverTravail(repo: string, o: { lot?: string; moment: string; branche?: boolean; essais?: number }):
  { etat: 'commit' | 'propre' | 'refus'; ligne: string; sha?: string };
export function fragmentsEnveloppe(cwd: string, o: OptsExecuteur['sauvegarde'], delaiMs: number): { sauver: string; minuteur: string };
export function apresArret(cwd: string, o: OptsExecuteur['sauvegarde'], r: { error?: Error; signal?: NodeJS.Signals | null; status: number | null; stdout?: string | null }): string;
/** Les options d'un appel de l'exécuteur ; `sauvegarde` (cadence run) : le commit wip de la session à T-avantMs (15 min) et avant SIGTERM, son lot cité. */
export interface OptsExecuteur { cwd: string; env: NodeJS.ProcessEnv; commande?: string[]; sauvegarde?: { lot?: string; avantMs?: number } }
export function lancerEnveloppe(commande: string[], args: string[], o: OptsExecuteur, delaiMs: number): import('node:child_process').SpawnSyncReturns<string>;
export { coutDeSession, type PasseCout } from './cout-session.mjs';
