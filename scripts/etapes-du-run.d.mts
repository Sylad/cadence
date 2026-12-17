export const SUJET_CONFLIT: string, SUJET_REVUE: string, SUJET_QA: string;
export interface EtapeNotee { nom: string; depuis: string; delai_ms?: number }
export function noterEtape<E extends object>(e: E, nom: string, maintenant?: Date): E;
/** L1214 : le délai des commandes de la porte (ms), noté sur l'entrée « porte » si elle est la dernière ; rend `e`. */
export function noterDelaiCommandes<E extends object>(e: E, delai: number): E;
/** `e` : l'état du run (son champ `etapes`, s'il en a). */
export function etapeDeSujet(sujet: string | undefined, e?: object): string;
