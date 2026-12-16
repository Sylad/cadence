/** Un mot de la commande : sa valeur, `litteral` faux quand bash le changerait (variable, substitution, motif), `brut` tel qu'écrit. */
export type Mot = { mot: string; litteral: boolean; brut: string; pos: number };
export type Commande =
  | { type: 'simple'; mots: Mot[]; assignations: string[] }
  | { type: 'fonction'; nom: string; corps: Commande }
  | { type: 'groupe' | 'sous'; l: Liste }
  | { type: 'si'; listes: Liste[] }
  | { type: 'rien' | 'arret' };
export type Tube = { non: boolean; cmds: Commande[] };
export type Chaine = { tubes: Tube[]; ops: ('&&' | '||')[] };
export type Liste = { n: Chaine; fond: boolean }[];
/** Une assignation en tête de mot (`FOO=`, `FOO+=`). */
export const ASSIGNATION: RegExp;
/** Une commande qu'on ne sait pas lire jusqu'au bout. */
export class Illisible extends Error {}
/** L1135 : l'arbre d'une commande de shell (liste → chaîne && || → tube → commande) ; lève Illisible quand elle n'est pas lue jusqu'au bout. */
export function analyser(s: string): Liste;
