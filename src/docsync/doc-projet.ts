// L1124 : un projet sans README ou sans clé `docs.sync` se voit au tour du lead et à la reprise de session. Vécu : alfred créé le 05-12 sans l'un ni
// l'autre, vu par l'humain le 10-12.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isObject, readYamlFile } from '../config/yaml-keys.js';

/** Ce qui manque à la documentation d'un projet, dans cet ordre. */
export type DocManque = 'README' | 'docs.sync';

function estFichier(chemin: string): boolean {
  try {
    return statSync(chemin).isFile();
  } catch {
    return false; // lien cassé ou en boucle
  }
}

/** Le README à la racine de `root` (casse et extension libres : README.md, readme.rst, README ; un lien compte s'il mène à un fichier), ou null. */
export function readmeDe(root: string): string | null {
  const noms = readdirSync(root).filter((n) => /^readme(\.|$)/i.test(n) && estFichier(join(root, n))).sort();
  return noms.find((n) => n.toLowerCase() === 'readme.md') ?? noms[0] ?? null;
}

/** La table de cadence.yaml déclare `docs.sync` ; une liste vide est un choix écrit (rien à tenir), une clé sans valeur ne l'est pas. */
export const aDocsSync = (doc: unknown): boolean => isObject(doc) && isObject(doc.docs) && doc.docs.sync != null;

/** Ce qui manque au projet : README à la racine, `docs.sync` de `configFile` (à défaut le cadence.yaml de la racine). Un yaml illisible ne dit rien de la clé (il a sa propre erreur). */
export function docManques(root: string, configFile: string | null): DocManque[] {
  const manques: DocManque[] = readmeDe(root) === null ? ['README'] : [];
  try {
    if (!aDocsSync(readYamlFile(configFile ?? join(root, 'cadence.yaml')))) manques.push('docs.sync');
  } catch {
    // inconnu, pas manquant
  }
  return manques;
}

/** Le champ `docManques` d'une ligne du tour ; absent quand tout y est. */
export function docChamp(root: string, configFile: string | null): { docManques?: DocManque[] } {
  const manques = docManques(root, configFile);
  return manques.length ? { docManques: manques } : {};
}

/** « doc · alfred : ni README ni clé docs.sync — … » ; `geste` est la commande qui pose ce qui manque, telle qu'on la tape de là où on lit la ligne. */
export function docLigne(projet: string, manques: DocManque[], geste: string): string {
  const quoi = manques.length > 1 ? 'ni README ni clé docs.sync' : manques[0] === 'README' ? 'pas de README' : 'pas de clé docs.sync dans cadence.yaml';
  return `doc · ${projet} : ${quoi} — ${geste} pose ce qui manque, à relire et compléter`;
}
