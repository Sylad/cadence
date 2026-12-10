export interface EtapeNotee { nom: string; depuis: string }
export function noterEtape<E extends object>(e: E, nom: string, maintenant?: Date): E;
export function etapeDeSujet(sujet: string | undefined): string;
