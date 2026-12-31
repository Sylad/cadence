/** Vrai si `p` est hors de `base` (deux vrais chemins). */
export function sort(base: string, p: string): boolean;
/** L1239 : dans `copie` (copie du dossier de vrai chemin `de`), les liens qui sortent de `frontiere` refaits vers leur cible vivante. */
export function refaireLiensSortants(frontiere: string, de: string, copie: string): void;
/** L1239 : les liens morts de `nm` après npm ci reprennent la cible vivante qu'ils ont dans le premier node_modules de `sources` qui la connaît ;
 * L1355 : jamais une cible interne à `frontiere` (racine de l'arbre principal), rendue telle que le verrou la nomme. */
export function garderLiensVivants(sources: string[], nm: string, frontiere: string): string[];
