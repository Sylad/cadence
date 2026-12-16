type Env = Record<string, string | undefined>;
/** L1135 : le temps laissé à chaque appel de shell de la vérification. */
export const DELAI_OUTILS_MS: number;
/** `pathRelatif` : le PATH du run a un dossier relatif (ce qui suit un `cd` n'est pas cherché). */
type Lecture = { pathRelatif?: boolean };
/** Les noms de commande dont l'absence ferait échouer une ligne de porte à coup sûr (rien pour un mot illisible, une commande rattrapée ou sous condition, un PATH posé par la ligne). */
export function outilsDeCommande(commande: string, o?: Lecture): string[];
/** Les outils du PATH (sans « / ») qu'appellent `commandes`, les étapes de la porte : nom → commandes qui l'appellent ; après une étape qui installe des outils, les suivantes ne sont pas lues. */
export function outilsDesCommandes(commandes: string[], o?: Lecture): Map<string, string[]>;
/** Les `noms` que bash -c ne trouve pas dans `cwd` avec `env` ; `illisible` : la recherche n'a pas pu se faire, rien n'est dit absent. */
export function introuvables(noms: string[], o: { cwd: string; env?: Env; delaiMs?: number }): { absents: string[]; illisible?: string };
/** Où un shell de connexion de l'utilisateur trouve chaque nom ; `lu` : un de ces shells a fini sa recherche. */
export function ouSontIls(noms: string[], o?: { env?: Env; delaiMs?: number }): { trouves: Map<string, string>; lu: boolean };
/** L1135 : les outils de la porte introuvables sur le PATH du run, en problèmes de environnement-porte.mjs ; `outil` : leur nom. */
export function outilsAbsents(a: { commandes?: string[]; noms?: string[]; cwd: string; env?: Env; qui: string; out?: (l: string) => void; delaiMs?: number }):
  { probleme: string; remede: string; outil: string }[];
