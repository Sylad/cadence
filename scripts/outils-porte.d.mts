type Env = Record<string, string | undefined>;
/** L1135 : le temps laissé à chaque appel de shell de la vérification. */
export const DELAI_OUTILS_MS: number;
/** Les noms de commande qu'une ligne de porte fait chercher à bash (premier mot, préfixes env/timeout/nice…, bash -c) ; un mot illisible sûrement est laissé. */
export function outilsDeCommande(commande: string): string[];
/** Les outils du PATH (sans « / ») qu'appellent `commandes` : nom → commandes qui l'appellent. */
export function outilsDesCommandes(commandes: string[]): Map<string, string[]>;
/** Les `noms` que bash -c ne trouve pas dans `cwd` avec `env` ; `illisible` : la recherche n'a pas pu se faire, rien n'est dit absent. */
export function introuvables(noms: string[], o: { cwd: string; env?: Env; delaiMs?: number }): { absents: string[]; illisible?: string };
/** Où un shell de connexion de l'utilisateur trouve chaque nom ; `lu` : un de ces shells a fini sa recherche. */
export function ouSontIls(noms: string[], o?: { env?: Env; delaiMs?: number }): { trouves: Map<string, string>; lu: boolean };
/** L1135 : les outils de la porte introuvables sur le PATH du run, en problèmes de environnement-porte.mjs ; `outil` : leur nom. */
export function outilsAbsents(a: { commandes?: string[]; noms?: string[]; cwd: string; env?: Env; qui: string; out?: (l: string) => void; delaiMs?: number }):
  { probleme: string; remede: string; outil: string }[];
