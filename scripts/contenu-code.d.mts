/** Un fichier que le commit de version porte ; un fragment de changelog.d/ seulement s'il est retiré. */
export function fichierDeVersion(f: string, retire: boolean): boolean;
/** Le JSON sans les champs `version` qu'une release réécrit ; `{}` pour un fichier absent, null pour un JSON illisible. */
export function sansVersion(texte: string | null): string | null;
/** Le premier fichier de code qui diffère entre deux commits (`plan` : le chemin du plan ; `versions` false : un fichier de version compte) ; null quand leur contenu de code est le même. */
export function ecartDeCode(depot: string, a: string, b: string, plan?: string, versions?: boolean): string | null;
