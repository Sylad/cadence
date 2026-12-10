// L1017 : les images qu'une pièce Markdown ou HTML cite (« ![…](fig.png) », « ![…][ref] », « <img src="fig.png"> ») sont à lire comme la pièce :
// un .md lu en entier sans ses figures n'est pas lu (constat de Sylvain du 02-12 : « 90 % du temps la doc était pas lue, tronquée, les images ignorées »).
// Une seule définition, partagée par le hook de lecture obligatoire (v2/hooks/lecture-obligatoire.mjs), la mesure lectureReferences du banc séquence
// (v2/src/sequence/mesures.ts, par scripts/lecture-cat.mjs) et le brief qui nomme les pièces à lire (avecPiecesALire, v2/src/run/aiguillage.ts).
// Seule une figure que Read peut montrer et qui existe compte : une URL (http:, data:…), un fichier absent ou illisible, une figure citée dans un bloc
// de code ou un commentaire HTML ne sont pas exigés (le hook attendrait une lecture impossible). JavaScript sans dépendance : le hook tourne sous node nu.
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

/** Documents dont on lit les figures. */
export const DOCUMENT = /\.(md|markdown|mdx|html?)$/i;
/** Images que Read montre (comme BINAIRES_LUS de scripts/pieces-run.mjs). */
export const FIGURE = /\.(png|jpe?g|gif|webp)$/i;

/** Texte d'un document sans ce qui n'est pas cité : commentaires HTML, et pour Markdown les blocs de code (``` ou ~~~, indentés exclus) et le code en ligne. */
function sansCode(texte, markdown) {
  const t = texte.replace(/<!--[\s\S]*?-->/g, ' ');
  if (!markdown) return t;
  const lignes = [];
  let cloture = null; // clôture du bloc de code ouvert (``` ou ~~~, au moins aussi longue), sinon null
  for (const l of t.split('\n')) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1];
    if (cloture) {
      if (f && f[0] === cloture[0] && f.length >= cloture.length && !l.slice(l.indexOf(f) + f.length).trim()) cloture = null;
    } else if (f) cloture = f;
    else lignes.push(l.replace(/`[^`]*`/g, ' '));
  }
  return lignes.join('\n');
}

/** Cibles citées comme images par le texte (sans filtre) : images Markdown en ligne et par référence, balises <img src>. */
export function ciblesImages(texte, markdown = true) {
  const t = sansCode(texte, markdown), cibles = [];
  for (const m of t.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) cibles.push(m[1] ?? m[2] ?? m[3]);
  if (!markdown) return cibles;
  const alt = String.raw`!\[((?:[^\[\]\\]|\\.|\[[^\]]*\])*)\]`;
  for (const m of t.matchAll(new RegExp(`${alt}\\(\\s*(?:<([^>\\n]*)>|([^\\s)]+))`, 'g'))) cibles.push(m[2] ?? m[3]);
  const defs = new Map();
  for (const m of t.matchAll(/^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]*)>|(\S+))/gm)) {
    const cle = m[1].trim().toLowerCase();
    if (!defs.has(cle)) defs.set(cle, m[2] ?? m[3]);
  }
  for (const m of t.matchAll(new RegExp(`${alt}(?:\\[([^\\]]*)\\]|(?![(\\[]))`, 'g'))) {
    const cible = defs.get((m[2] || m[1]).trim().toLowerCase());
    if (cible !== undefined) cibles.push(cible);
  }
  return cibles;
}

/** Chemin absolu d'une cible relative au document, ou null : URL (schéma, //), ancre seule, vide. Ancre et requête retirées, %XX décodés. */
function cheminDe(cible, doc) {
  const c = String(cible ?? '').trim().split(/[?#]/)[0];
  if (!c || /^[a-z][a-z0-9+.-]*:/i.test(c) || c.startsWith('//')) return null;
  let d = c;
  try { d = decodeURIComponent(c); } catch { /* %XX invalide : tel quel */ }
  return isAbsolute(d) ? resolve(d) : resolve(dirname(resolve(doc)), d);
}

const lisible = (f) => { try { accessSync(f, constants.R_OK); return statSync(f).isFile(); } catch { return false; } };

/** Figures que cite le document `doc` (Markdown ou HTML) : chemins absolus d'images existantes et lisibles, sans doublon (balises <img> d'abord, puis images Markdown). */
export function figuresCitees(doc) {
  if (!DOCUMENT.test(doc) || !lisible(doc)) return [];
  let texte;
  try { texte = readFileSync(doc, 'utf8'); } catch { return []; }
  const vus = new Set();
  for (const c of ciblesImages(texte, !/\.html?$/i.test(doc))) {
    const f = cheminDe(c, doc);
    if (f && FIGURE.test(f) && lisible(f)) vus.add(f);
  }
  return [...vus];
}

/** Les fichiers donnés, chacun suivi des figures qu'il cite et qui ne sont pas déjà dans la liste (un dossier ou un fichier qui n'est pas un document : rien). */
export function avecFigures(fichiers) {
  const tous = [], vus = new Set(fichiers.map((f) => resolve(f)));
  for (const f of fichiers) {
    tous.push(f);
    for (const g of figuresCitees(f)) if (!vus.has(g)) { vus.add(g); tous.push(g); }
  }
  return tous;
}
