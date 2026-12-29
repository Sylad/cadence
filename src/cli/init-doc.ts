// L1124 : la documentation que `cadence init` propose à un projet : un README minimal à remplir et une clé `docs.sync` par défaut. N'écrase rien.
import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isMap, isNode, isScalar, parse, parseDocument, stringify, type Pair, type YAMLMap } from 'yaml';
import { isObject } from '../config/yaml-keys.js';
import { aDocsSync, readmeDe } from '../docsync/doc-projet.js';

/** Pose README.md depuis `gabarit` quand la racine n'a aucun README ; rend la ligne du rapport. */
export function poserReadme(dir: string, gabarit: string, titre: string): string {
  const la = readmeDe(dir);
  if (la) return `${la} : déjà là, gardé`;
  // « wx » : un README apparu depuis la lecture n'est jamais écrasé ; un dossier de ce nom prend la place, la suite d'init se fait quand même
  try {
    writeFileSync(join(dir, 'README.md'), gabarit.replace('{{PROJET}}', () => titre), { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    return readmeDe(dir) ? 'README.md : apparu pendant cadence init, gardé'
      : "README.md : un dossier ou un lien sans fichier porte ce nom, rien d'écrit ; à renommer ou retirer, puis rejouer cadence init";
  }
  return 'README.md : posé, à remplir (rôle, briques, schéma Mermaid)';
}

/** Les dossiers de code usuels : la règle par défaut nomme ceux qui existent, une règle sur un dossier absent ne verrait jamais rien. */
const DOSSIERS_DE_CODE = ['src', 'app', 'apps', 'lib', 'bin', 'cmd', 'internal', 'pkg', 'packages', 'server', 'backend', 'frontend'];

const dossiersDeCode = (dir: string): string[] => DOSSIERS_DE_CODE.filter((d) => statSync(join(dir, d), { throwIfNoEntry: false })?.isDirectory());

/** La clé `sync` par défaut, ses lignes au retrait `r` : le code trouvé dans `dir` (à défaut `src`), le README du projet. */
function lignesSync(dir: string, r: string): string {
  const trouves = dossiersDeCode(dir);
  const paths = [...(trouves.length ? trouves : ['src']).map((d) => `${d}/**`), "'!**/*.test.*'", "'!**/test/**'", "'!**/tests/**'"];
  return `${r}sync:\n${r}  - paths: [${paths.join(', ')}]   # le code : à ajuster aux dossiers du projet\n${r}    docs: ['${readmeDe(dir) ?? 'README.md'}', 'docs/**']\n`;
}

/** Le bloc `docs:` d'un cadence.yaml qui n'a pas la clé. */
export const blocDocs = (dir: string): string =>
  `# La documentation suit le code (L1124, docs/news.md) : un lot qui change paths sans toucher un des docs est un écart de raf check.\ndocs:\n${lignesSync(dir, '  ')}`;

/** Le texte de `docs:` réécrit en bloc : `sync` en tête, les autres clés gardées, une clé `sync` sans valeur retirée. */
function blocRepris(dir: string, docs: unknown): string {
  const reste = isObject(docs) ? Object.fromEntries(Object.entries(docs).filter(([k]) => k !== 'sync')) : {};
  return `${lignesSync(dir, '  ')}${Object.keys(reste).length ? stringify(reste, { lineWidth: 0 }).replace(/^(?=.)/gm, '  ') : ''}`;
}

const finDeLigne = (texte: string, i: number): number => (texte.indexOf('\n', i) + 1 || texte.length + 1) - 1;

const estCle = (p: Pair, nom: string): boolean => isScalar(p.key) && p.key.value === nom;
const place = (n: unknown): [number, number] | null => (isNode(n) && n.range ? [n.range[0], n.range[1]] : null);

/** `docs:` en bloc : la règle devant la première clé, ou sous un `sync:` sans valeur, dont le commentaire reste. */
function dansLeBloc(dir: string, texte: string, docs: YAMLMap): string | null {
  const vide = docs.items.find((p) => estCle(p, 'sync'));
  const tete = place((vide ?? docs.items[0])?.key)?.[0];
  if (tete === undefined) return null;
  const debut = texte.lastIndexOf('\n', tete - 1) + 1;
  const lignes = lignesSync(dir, texte.slice(debut, tete));
  if (!vide) return `${texte.slice(0, debut)}${lignes}${texte.slice(debut)}`;
  const fin = finDeLigne(texte, tete);
  const ligne = texte.slice(tete, fin).replace(/^(\S+?:)[ \t]*(?:~|null)?/i, '$1');
  return `${texte.slice(0, tete)}${ligne}\n${lignes.slice(lignes.indexOf('\n') + 1)}${texte.slice(fin + 1)}`;
}

/** Le texte avec `sync` dans la clé `docs`, d'après les positions du yaml lu ; null pour une forme qu'on ne réécrit pas (commentaire dans un `{ … }`, valeur qui n'est pas une table). */
function insereSync(dir: string, texte: string): string | null {
  const racine = parseDocument(texte).contents;
  const paire = isMap(racine) ? racine.items.find((p) => estCle(p, 'docs')) : undefined;
  const docs = paire?.value, cle = place(paire?.key), valeur = place(docs);
  if (isMap(docs) && !docs.flow) return dansLeBloc(dir, texte, docs);
  if (!cle || !valeur || !(isMap(docs) || (isScalar(docs) && docs.value === null))) return null;
  // vide ou sur une ligne : la clé passe en bloc, un commentaire en fin de ligne reste
  if (texte.slice(cle[0], valeur[1]).includes('#')) return null;
  const fin = finDeLigne(texte, valeur[1]);
  return `${texte.slice(0, cle[0])}docs:${texte.slice(valeur[1], fin).replace(/^#/, '   #')}\n${blocRepris(dir, isMap(docs) ? docs.toJSON() : null)}${texte.slice(fin + 1)}`;
}

/** Le texte de cadence.yaml avec `sync` ajouté à une clé `docs` déjà là, le reste inchangé ; null quand l'ajout ne se fait pas ou ne se relit pas comme voulu. */
export function avecSync(dir: string, texte: string): string | null {
  try {
    const neuf = insereSync(dir, texte);
    if (neuf === null) return null;
    const avant = parse(texte) as Record<string, unknown>;
    const apres = parse(neuf) as Record<string, unknown>;
    const sansSync = (docs: unknown): unknown => (isObject(docs) ? Object.fromEntries(Object.entries(docs).filter(([k]) => k !== 'sync')) : {});
    const memes = isDeepStrictEqual({ ...apres, docs: sansSync(apres.docs) }, { ...avant, docs: sansSync(avant.docs) });
    return aDocsSync(apres) && memes ? neuf : null;
  } catch {
    return null;
  }
}

/** Ce qu'on dit quand `docs:` est là sans `sync` et ne se complète pas seul : la clé entière, telle qu'elle doit être. */
export const syncALaMain = (dir: string, docs: unknown): string =>
  `cadence.yaml : docs est là sans sync (rien d'écrit) ; à remplacer à la main, toute la clé docs, par :\ndocs:\n${blocRepris(dir, docs).trimEnd()}`;

/** Aucun dossier de code usuel : la règle posée vise `src/**`, qui n'existe pas encore. */
export const codeInconnu = (dir: string): string[] => (dossiersDeCode(dir).length ? []
  : ["cadence.yaml : aucun dossier de code reconnu, docs.sync vise src/** : régler paths sur ceux du projet, sinon la règle ne voit rien"]);
