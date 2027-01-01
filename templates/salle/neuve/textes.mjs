// L1349 : les formats de la page neuve de la salle (docs/salle.md, « The new page »). Des fonctions pures : les phrases viennent du serveur, la page
// n'écrit que les durées qui avancent, les nombres et l'heure.

/** L'espace insécable des heures, des durées et de la ponctuation double. */
export const NB = '\u00a0';

/** Un texte reçu, prêt pour du HTML (contenu ou attribut). */
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Un texte écrit en français : espaces insécables de la ponctuation double et des guillemets, apostrophe courbe ; prêt pour du HTML. */
export const dit = (s) => esc(String(s ?? '').replace(/ (?=[:?!;»%])/g, NB).replace(/« /g, `«${NB}`).replace(/'/g, '’'));

const deux = (n) => String(n).padStart(2, '0');
/** « 13 h 05 », heure locale. */
export const heure = (t) => { const d = new Date(t); return `${d.getHours()}${NB}h${NB}${deux(d.getMinutes())}`; };
/** « 17 mars », « 1er janvier ». */
export const jour = (t) => { const d = new Date(t), j = d.getDate(); return `${j === 1 ? '1er' : j}${NB}${d.toLocaleDateString('fr-FR', { month: 'long' })}`; };

/** « 0 min », « 45 min », « 1 h 10 », « 2 h », puis « 1 j », « 1 j 2 h » à partir de 24 h ; « – » sans mesure. */
export function duree(minutes) {
  if (!Number.isFinite(minutes)) return '–';
  const m = Math.max(0, Math.floor(minutes)), h = Math.floor(m / 60);
  if (h >= 24) return `${Math.floor(h / 24)}${NB}j${h % 24 ? `${NB}${h % 24}${NB}h` : ''}`;
  return h ? `${h}${NB}h${m % 60 ? `${NB}${deux(m % 60)}` : ''}` : `${m}${NB}min`;
}

/** « 1 lot », « 3 lots » : le pluriel à partir de 2. */
export const pluriel = (n, un, plusieurs = `${un}s`) => `${n}${NB}${n > 1 ? plusieurs : un}`;
