export const SUJET_CONFLIT: string, SUJET_REVUE: string, SUJET_QA: string;
export interface EtapeNotee { nom: string; depuis: string }
export function noterEtape<E extends object>(e: E, nom: string, maintenant?: Date): E;
/** `e` : l'état du run (son champ `etapes`, s'il en a). */
export function etapeDeSujet(sujet: string | undefined, e?: object): string;
