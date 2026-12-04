/** L1050 : une reprise après erreur d'API passagère (champ `reprises_api` de l'état d'un run, v2/src/run/run.ts) : quand et sur quelle machine l'erreur est
 * arrivée, la ligne citée, la session reprise, le numéro de la reprise dans la suite, l'attente avant elle, la passe de session qui a fini sur l'erreur. */
export interface RepriseApi { quand: string; machine: string; erreur: string; session: string; essai: number; attente_s: number; passe: number; /** L1055 r1 : l'heure de la relance, absente si l'attente a été coupée. */ relance?: string }
export interface EtatApi { reprises_api?: RepriseApi[] }
interface EnReprise extends EtatApi { session: string; etat: string; detail: string; passes?: unknown[] }
interface SortieReprise { out: (l: string) => void; maintenant?: () => Date; attendre?: ((ms: number) => void) | null; dormir: (ms: number) => unknown; heure: (iso: string) => string; fini: string }
export const REPRISES_API_MAX: number;
export const ATTENTES_API_MS: readonly number[];
export const STATUTS_PASSAGERS: readonly number[];
export const FENETRE_RECIDIVE_MS: number;
export function erreurApiPassagere(diagnostic: string, statut?: number | null): string | null;
export function ligneRepriseApi(r: RepriseApi, heure: (iso: string) => string): string;
export function ligneRecidive(r: RepriseApi, heure: (iso: string) => string, quand: string): string;
export function lignesReprisesApi(e: EtatApi, heure: (iso: string) => string): string[];
export function consigneRepriseApi(erreur: string, fini: string): string;
export function echecOuReprise<E extends EnReprise>(e: E, r: { echec: string | null; diagnostic?: string | null; statut?: number | null }, o: SortieReprise, sauver: (e: E) => unknown, relancer: (consigne: string) => boolean): boolean;
