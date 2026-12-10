// Une pièce lue par `cat <pièce>` seul compte comme lue en entier, pour le hook de lecture obligatoire du mode complet de cadence run
// (v2/hooks/lecture-obligatoire.mjs) comme pour la mesure lectureReferences du banc (v2/src/sequence/mesures.ts), par lectures() de v2/hooks/lecture.mjs.
// Sinon la session qui lit la pièce par cat la relit par Read et la pièce entre deux fois dans le contexte
// (docs/mesures/relecture-hook-lecture-2026-12-01.md). Seule la sortie rendue à la session fait foi : tronquée ou déportée par Claude Code
// (<persisted-output>), ou d'un fichier changé depuis, elle ne couvre rien. Un PDF ou une image ne se lit pas par cat.
// JavaScript sans dépendance : le hook tourne sous node nu.
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
// L1017 : les figures qu'une pièce cite sont à lire comme elle ; le hook et la mesure les prennent ici, avec la lecture par cat.
export { avecFigures } from './figures.mjs';

/** Fichier lu par une commande Bash qui n'est que `cat <fichier>` (un seul chemin, sans tube, redirection, option, glob ni variable) :
 * son chemin absolu (relatif : depuis `cwd`, le dossier courant de l'appel), sinon null. */
export function catSeul(cmd, cwd) {
  const m = /^\s*cat\s+('[^'\n]+'|"[^"\n$`\\]+"|[^\s'"$`\\|&;<>()*?[\]{}~-][^\s'"$`\\|&;<>()*?[\]{}~]*)\s*$/.exec(String(cmd ?? ''));
  if (!m) return null;
  const f = m[1].replace(/^(['"])(.*)\1$/, '$2');
  if (isAbsolute(f)) return resolve(f);
  return typeof cwd === 'string' && isAbsolute(cwd) ? resolve(cwd, f) : null;
}

/** Appel `cat <fichier>` seul ? (Bash dont catSeul trouve le fichier.) */
export const estCat = (a) => a?.name === 'Bash' && catSeul(a.input?.command, a.cwd) !== null;

/** Texte rendu par un tool_result : contenu chaîne, ou blocs texte joints. */
const texteDe = (x) => {
  if (typeof x.content === 'string') return x.content;
  return Array.isArray(x.content) ? x.content.filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')).join('\n') : '';
};

/** Texte de chaque tool_result réussi d'une ligne de transcript dont l'id est dans `ids` ; la ligne n'est analysée que si elle cite un de ces ids. */
export function sorties(ligne, ids) {
  if (!ids.size || !ligne.includes('"tool_use_id"') || ![...ids].some((id) => ligne.includes(id))) return [];
  let d;
  try { d = JSON.parse(ligne); } catch { return []; }
  const c = Array.isArray(d?.message?.content) ? d.message.content : [];
  return c.filter((x) => x?.type === 'tool_result' && ids.has(x.tool_use_id) && x.is_error !== true).map((x) => ({ id: x.tool_use_id, texte: texteDe(x) }));
}

/** Sorties des `cat <fichier>` seuls parmi `appels`, lues dans les `lignes` d'un transcript (id → texte). */
export function sortiesCat(lignes, appels) {
  const cats = new Set(appels.filter(estCat).map((a) => a.id));
  return new Map(lignes.flatMap((l) => sorties(l, cats)).map((x) => [x.id, x.texte]));
}

/** Le Read équivalent d'un cat seul dont la sortie (`textes.get(id)`) est le fichier texte entier : même id, tout le fichier ; sinon null. */
export function readDuCat(a, textes) {
  const f = estCat(a) ? catSeul(a.input?.command, a.cwd) : null, t = textes.get(a?.id);
  if (!f || t === undefined || /\.(pdf|png|jpe?g|gif|webp|bmp)$/i.test(f)) return null;
  try { return readFileSync(f, 'utf8').trim() === t.trim() ? { id: a.id, name: 'Read', input: { file_path: f, offset: 1, limit: Infinity }, cwd: a.cwd } : null; } catch { return null; }
}

/** Les appels, chaque cat entier remplacé par son Read équivalent (readDuCat) : ce que lit lectures() de v2/hooks/lecture.mjs (la mesure). */
export const commeRead = (lignes, appels) => { const t = sortiesCat(lignes, appels); return appels.map((a) => readDuCat(a, t) ?? a); };

/** Suivi des cat d'un transcript lu ligne à ligne (le hook) : `ligne(l, appels)` note les cat seuls de la ligne et les sorties qu'elle porte (un appel
 * précède son résultat) ; `commeRead()` rend le Read équivalent de chaque cat entier. Le transcript n'est pas gardé, mais la mémoire n'est pas bornée :
 * chaque cat seul et sa sortie entière y restent jusqu'à la fin de la lecture. */
export function suiviCats() {
  const cats = new Map(), ids = new Set(), textes = new Map();
  return {
    ligne(l, appels) {
      for (const a of appels) if (estCat(a)) { cats.set(a.id, a); ids.add(a.id); }
      for (const s of sorties(l, ids)) textes.set(s.id, s.texte);
    },
    commeRead: () => [...cats.values()].map((a) => readDuCat(a, textes)).filter(Boolean),
  };
}
