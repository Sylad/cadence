// L1349 : le contenu du détail, un seul <dialog> : ce que les boutons « Voir la file », « et N autres », « + n autres » et « Journal complet » ouvrent.
import { minutesDe, nomDite } from './cartes.mjs';
import { dit, duree, esc, heure, NB, pluriel } from './textes.mjs';
import { deColonne, entree, ligneDOrigine, machinesDe, phrases } from './zones.mjs';

const tableau = (titres, lignes) => `<table><tr>${titres.map((t) => `<th scope="col">${t}</th>`).join('')}</tr>${lignes.map((l) => `<tr>${l.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
const gris = (s) => `<span class="g">${s}</span>`;

function file(v) {
  const f = v.afaire ?? { n: null, lots: [] }, lue = f.lue ? `, file lue à ${heure(f.lue)}` : '', reste = f.entiere && f.n > f.lots.length ? f.n - f.lots.length : 0;
  return { titre: 'À faire', corps: `<p class="g">${f.entiere ? `${pluriel(f.n ?? f.lots.length, 'lot')}${lue}` : `Les prochains connus${f.n === null ? '' : `, sur ${pluriel(f.n, 'lot')}`}`}</p>`
    + tableau(['Rang', 'Lot', 'Projet', 'Titre'], f.lots.map((l, i) => [i + 1, `<b>${esc(l.lot)}</b>`, gris(esc(l.projet)), dit(l.titre)]))
    + (reste ? `<p class="g">et ${pluriel(reste, 'autre')}, que le relevé ne nomme pas</p>` : '') };
}

const ETAPE = { code: 'Code', tests: 'Tests', relecture: 'Relecture', correction: 'Correction', entree: 'Entrée' };
const etatDe = (l) => (l.note ? dit(l.note) : l.actif ? 'en cours' : '');
const cartes = (lots, maintenant) => tableau(['Lot', 'Projet', 'Étape', 'Durée', 'État'],
  lots.map((l) => [`<b>${esc(l.lot)}</b>`, gris(esc(l.projet)), ETAPE[l.colonne], l.depuis ? duree(minutesDe(l, maintenant)) : '–', etatDe(l)]));

/** « + n autres » d'une machine : son matériel en tête, puis toutes ses cartes ; d'une zone du bassin : toutes les siennes. */
function cartesDe(v, quoi, maintenant) {
  if (!quoi.startsWith('machine:')) return { titre: ETAPE[quoi], corps: cartes(deColonne(v, quoi), maintenant) };
  const x = machinesDe(v).find(({ m }) => `machine:${m.nom}` === quoi);
  return x ? { titre: esc(nomDite(x.m)), corps: `<p class="g">${[x.m.libelle, x.r.texte].filter(Boolean).map(dit).join('<br>')}</p>${cartes(x.cartes, maintenant)}` } : null;
}

/** Le détail nommé par `quoi` (l'attribut `data-ouvre` de son bouton) ; null : ce qu'il montrait n'existe plus. */
export function detail(quoi, v, maintenant) {
  if (quoi === 'file') return file(v);
  if (quoi === 'regarder') return { titre: `${v.regarder.length}${NB}à regarder`, corps: `<ul class="regarder">${v.regarder.map((x) => entree(x, v)).join('')}</ul>` };
  if (quoi === 'journal') return { titre: 'Journal complet', corps: `<ul class="ev">${phrases(v).map((x) => `<li><span>${heure(x.heure)}</span><span>${dit(x.phrase.texte)}<br>${gris(esc(ligneDOrigine(x)))}</span></li>`).join('')}</ul>` };
  return quoi.startsWith('cartes:') ? cartesDe(v, quoi.slice('cartes:'.length), maintenant) : null;
}
