// L1124 : la documentation que `cadence init` propose à un projet : un README minimal à remplir et une clé `docs.sync` par défaut. N'écrase rien.
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { isObject } from '../config/yaml-keys.js';
import { readmeDe } from '../docsync/doc-projet.js';

/** Pose README.md depuis `gabarit` quand la racine n'a aucun README ; rend la ligne du rapport. */
export function poserReadme(dir: string, gabarit: string, titre: string): string {
  const la = readmeDe(dir);
  if (la) return `${la} : déjà là, gardé`;
  // « wx » : un README apparu depuis la lecture n'est jamais écrasé ; un dossier de ce nom prend la place, la suite d'init se fait quand même
  try {
    writeFileSync(join(dir, 'README.md'), gabarit.replace('{{PROJET}}', () => titre), { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    return statSync(join(dir, 'README.md'), { throwIfNoEntry: false })?.isDirectory()
      ? "README.md : un dossier porte ce nom, rien d'écrit ; à renommer, puis rejouer cadence init"
      : 'README.md : apparu pendant cadence init, gardé';
  }
  return 'README.md : posé, à remplir (rôle, briques, schéma Mermaid)';
}

/** Les dossiers de code usuels : la règle par défaut nomme ceux qui existent, une règle sur un dossier absent ne verrait jamais rien. */
const DOSSIERS_DE_CODE = ['src', 'app', 'apps', 'lib', 'bin', 'cmd', 'internal', 'pkg', 'packages', 'server', 'backend', 'frontend'];

/** La clé `sync` par défaut, ses lignes au retrait `r` : le code trouvé dans `dir` (à défaut `src`), le README du projet. */
function lignesSync(dir: string, r: string): string {
  const trouves = DOSSIERS_DE_CODE.filter((d) => existsSync(join(dir, d)) && statSync(join(dir, d)).isDirectory());
  const paths = [...(trouves.length ? trouves : ['src']).map((d) => `${d}/**`), "'!**/*.test.*'", "'!**/test/**'", "'!**/tests/**'"];
  return `${r}sync:\n${r}  - paths: [${paths.join(', ')}]   # le code : à ajuster aux dossiers du projet\n${r}    docs: ['${readmeDe(dir) ?? 'README.md'}', 'docs/**']\n`;
}

/** Le bloc `docs:` d'un cadence.yaml qui n'a pas la clé. */
export const blocDocs = (dir: string): string =>
  `# La documentation suit le code (L1124, docs/news.md) : un lot qui change paths sans toucher un des docs est un écart de raf check.\ndocs:\n${lignesSync(dir, '  ')}`;

/**
 * Le texte de cadence.yaml avec `sync` ajouté en tête d'une clé `docs:` déjà là (docs.articles seul, par exemple), le reste inchangé ; null quand
 * l'ajout ne se relit pas comme voulu (`docs: { … }` sur une ligne, `sync:` sans valeur) : la ligne s'écrit alors à la main.
 */
export function avecSync(dir: string, texte: string): string | null {
  const tete = /^docs:[ \t]*(#.*)?\r?\n/m.exec(texte);
  if (!tete) return null;
  const fin = tete.index + tete[0].length;
  const retrait = /^(?:[ \t]*(?:#.*)?\r?\n)*( +)[^\s#]/.exec(texte.slice(fin))?.[1] ?? '  ';
  const neuf = `${texte.slice(0, fin)}${lignesSync(dir, retrait)}${texte.slice(fin)}`;
  try {
    const avant = parse(texte) as Record<string, unknown>;
    const apres = parse(neuf) as Record<string, unknown>;
    const { sync, ...reste } = apres.docs as Record<string, unknown>;
    const memes = isDeepStrictEqual({ ...apres, docs: reste }, { ...avant, docs: isObject(avant.docs) ? avant.docs : {} });
    return Array.isArray(sync) && memes ? neuf : null;
  } catch {
    return null;
  }
}

/** Ce qu'on dit quand `docs:` est là sans `sync` et ne se complète pas seul. */
export const syncALaMain = (dir: string): string =>
  `cadence.yaml : docs est là sans sync, à compléter à la main sous docs: (rien d'écrit)\n${lignesSync(dir, '  ').trimEnd()}`;
