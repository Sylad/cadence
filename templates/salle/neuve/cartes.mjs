// L1349 : les cartes de lot et les rivières des machines de la page neuve. Tout vient de la vue (`lots`, `rivieres`, `moyennes`) : la page ne calcule que
// la durée qui avance, la longueur de la barre et ce qui tient dans la hauteur.
import { couper } from './rangees.mjs';
import { dit, duree, esc, heure, NB, pluriel } from './textes.mjs';

/** Les règles dont la carte a une barre : un run, ou une relecture ou une correction en cours. Les autres attendent : leur durée est une attente. */
const AVEC_BARRE = new Set(['1', '2', '3', '4', '6', '8a']);
/** Le signe d'une carte donne sa couleur ; « en trop » se dit à part (`enTrop`), un lot lent peut l'être aussi. */
const CLASSE = { lu: 'muette tir', bloque: 'rouge', question: 'jaune', attente: 'tir', ratee: 'ratee jaune', lent: 'jaune' };
/** Ce qui attend sans signe : cadre tireté, sauf un conforme, qui attend simplement son entrée. */
const classeDe = (l) => CLASSE[l.signe] ?? (['8b', '9a', '9b'].includes(l.regle) ? 'tir' : '');
/** La couleur d'un « + n autres » : jaune si une des cartes cachées est jaune, rouge ou en trop. */
const aRegarder = (l) => l.enTrop || /jaune|rouge/.test(classeDe(l));

/** Au-delà de tant de caractères, une note ne tient plus à côté de la durée dans la colonne étroite de Tests. */
const NOTE_COURTE = 9;

/** Les minutes écrites sur une carte : depuis son début, jusqu'à maintenant ou jusqu'à l'heure où elle s'arrête. */
export const minutesDe = (l, maintenant) => ((l.jusqua ? Date.parse(l.jusqua) : maintenant) - Date.parse(l.depuis)) / 60_000;
/** « N104/relais » : la partie avant « / » ne se coupe jamais. */
function nom(n) {
  const i = n.indexOf('/');
  return i < 0 ? `<span class="nom"><i>${esc(n)}</i></span>` : `<span class="nom long"><i>${esc(n.slice(0, i))}</i><s class="coupe">${esc(n.slice(i))}</s></span>`;
}

/** La longueur de la barre en pour cent de la carte, dont la moyenne de l'étape est toujours la moitié ; null : pas de barre. */
export function barreDe(l, moyennes, maintenant) {
  const m = moyennes?.[l.colonne]?.minutes;
  return m > 0 && AVEC_BARRE.has(l.regle) ? Math.min(100, Math.max(0, (minutesDe(l, maintenant) / m) * 50)) : null;
}

const bulleDe = (l) => [`${l.projet ? `${l.projet}, ` : ''}${l.lot}${l.titre ? ` : ${l.titre}` : ''}`, l.lots?.length > 1 ? `Lots : ${l.lots.join(', ')}` : ''].filter(Boolean).join('\n');

/** Un travail hors lot occupe une machine sans être un lot : pas un bouton, pas d'histoire. */
function travail(l, o) {
  const debut = l.depuis ? `depuis ${heure(l.depuis)}` : '', places = l.places === undefined ? '' : `${pluriel(l.places, 'place')} ${l.places > 1 ? 'tenues' : 'tenue'}`;
  return `<div class="lot horslot ${o.classe}" data-testid="travail" data-cle="${esc(l.cle)}" tabindex="0"${l.actif ? ' data-actif="1"' : ''} role="group" aria-label="${dit(l.lot)}, hors lot"${o.style} data-bulle="${dit([l.lot, l.detail, debut, places].filter(Boolean).join('\n'))}">`
    + `<span class="l1"><span class="nom long"><s class="coupe">${esc(l.lot)}</s></span>${l.depuis ? `<span class="fin du">${duree(minutesDe(l, o.maintenant))}</span>` : ''}</span>`
    + `<span class="l2"><span class="coupe">${dit(l.titreCourt)}</span><span class="fin note">hors lot</span></span></div>`;
}

/**
 * La carte d'un lot. `o` : maintenant, moyennes, choisi (la clé du lot choisi), large (disposition en colonnes), rang (sa rangée dans la rivière).
 * En colonnes, une carte de Tests est étroite : le lot, puis la note ou le projet avec la durée ; son titre est dans la bulle. Une note qui ne
 * tiendrait pas à côté de la durée a la seconde ligne pour elle seule.
 */
export function carte(l, o) {
  const style = o.rang ? ` style="--r:${o.rang}"` : '', classe = o.rang ? l.colonne : '';
  if (l.signe === 'horslot') return travail(l, { ...o, classe, style });
  const b = barreDe(l, o.moyennes, o.maintenant), c = classeDe(l), du = `<span class="fin du">${duree(minutesDe(l, o.maintenant))}</span>`;
  const barre = b === null ? '' : `<span class="av" style="--l:${b.toFixed(2)}%"></span><span class="ar${l.actif ? ' respire' : ''}" style="--l:${b.toFixed(2)}%"></span><span class="mo"></span>`;
  const etroite = l.colonne === 'tests' && o.large, note = l.note || (l.colonne === 'tests' && !o.large ? 'en tests' : '');
  const longue = etroite && (l.note?.length ?? 0) > NOTE_COURTE;
  const teinte = { jaune: ' j', rouge: ' ro' }[c] ?? '';
  const l1 = `${nom(l.lot)}${longue ? du : etroite ? '' : `<span class="proj coupe">${esc(l.projet)}</span>${du}`}`;
  const l2 = etroite ? `<span class="coupe${teinte}">${l.note ? dit(l.note) : esc(l.projet)}</span>${longue ? '' : du}`
    : `<span class="coupe">${dit(l.titreCourt)}</span>${note ? `<span class="fin note">${dit(note)}</span>` : ''}`;
  // « b » : la barre peut passer sous la note ; un texte jaune ne va pas sur du bleu
  return `<button type="button" class="lot ${classe} ${c}${l.enTrop ? ` trop${b > 45 ? ' b' : ''}` : ''}${longue ? ' longue' : ''}" data-testid="lot" data-cle="${esc(l.cle)}" aria-pressed="${o.choisi === l.cle}"${style}`
    + ` data-bulle="${dit(bulleDe(l))}"${l.actif ? ' data-actif="1"' : ''}>${barre}<span class="l1">${l1}</span><span class="l2">${l2}</span></button>`;
}

const autres = (cachees, quoi, testid, classe = '', style = '') =>
  `<button type="button" class="plusn ${classe}${cachees.some(aRegarder) ? ' j' : ''}" data-testid="${testid}" data-ouvre="${esc(quoi)}"${style}>+${NB}${pluriel(cachees.length, 'autre')}</button>`;

/** Les cartes d'une zone du bassin : `max` rangées, la dernière comptant celles qui n'y tiennent pas. */
export function liste(cartes, max, zone, vide, o) {
  if (!cartes.length) return vide ? `<div class="dit vide">${vide}</div>` : '';
  const { vues, cachees } = couper(cartes, 0, max);
  return vues.map((l) => carte(l, o)).join('') + (cachees.length ? autres(cachees, `cartes:${zone}`, `${zone}-autres`) : '');
}

/** Le nom écrit d'une machine ; celle qui n'en a pas porte les cartes dont la machine n'est pas suivie (machinesDe). */
export const nomDite = (m) => m.nom || 'Ailleurs';

/** La ligne sous « 4 lots, 3 places » : la première vraie. `o.lue` : l'heure du relevé quand il ne répond plus (ses valeurs datent). */
function etatDeMachine(m, r, o) {
  const date = o.lue ? ` à ${heure(o.lue)}` : '';
  if (!m.nom) return '';
  if (r.muette) return `<b class="ro">muette depuis ${heure(r.muette)}</b>`;
  if (r.figee) return `<b class="j">figée depuis ${heure(r.figee)}</b>`;
  if (m.enLecture || !o.lu) return '<span class="g">lecture en cours</span>';
  if (r.places > 0 && r.prises > r.places && r.prises > r.lots) return `<b class="j">${pluriel(r.prises, 'place prise', 'places prises')}${date}</b>`;
  const degres = r.temperature === undefined ? '' : `${r.temperature}${NB}°C`;
  if (r.ecartee) return `<b class="j">${degres ? `${degres}, ` : ''}${dit(r.ecartee)}${date}</b>`;
  return `<span class="g">${degres ? degres + date : 'température inconnue'}</span>`;
}

/** Une place tenue ailleurs qu'en Code ou en Tests : la carte est dans le bassin, sa rangée reste ici. */
const renvoi = (l, rang) => `<div class="dit renvoi code" data-cle="renvoi ${esc(l.cle)}" style="--r:${rang}"><span class="coupe"><b>${esc(l.lot)}</b>, en ${l.colonne === 'relecture' ? 'relecture' : 'correction'}</span></div>`;

/** La rangée qui suit les cartes : ce qui est caché, les places libres, ou rien. */
function finDeRiviere(m, r, coupe, o) {
  if (!o.lu) return '';
  const style = ` style="--r:${coupe.vues.length + 1}"`;
  if (coupe.cachees.length) return autres(coupe.cachees, `cartes:machine:${m.nom}`, 'machine-autres', 'code', style);
  if (coupe.libres) return `<div class="dit code"${style}>${o.arrete ? pluriel(coupe.libres, 'place fermée', 'places fermées') : pluriel(coupe.libres, 'place libre', 'places libres')}</div>`;
  return coupe.vues.length ? '' : `<div class="dit code"${style}>${r.muette || !m.lu ? 'Lots inconnus' : 'Aucun lot'}</div>`;
}

/**
 * La rivière d'une machine : son nom, ses places, ses cartes sur `max` rangées. `o.arrete` : le moteur est arrêté, ses places libres sont
 * fermées ; `o.lu` : la première lecture est faite, avant elle rien n'est affirmé.
 */
export function riviere({ m, r, cartes }, max, o) {
  const coupe = couper(cartes, r.libres ?? 0, max), rangs = Math.max(2, coupe.rangs);
  const places = coupe.vues.map((l, i) => (l.colonne === 'code' || l.colonne === 'tests' ? carte(l, { ...o, rang: i + 1 }) : renvoi(l, i + 1))).join('');
  const id = `machine-${o.index}`, materiel = m.libelle ? ` tabindex="0" data-bulle="${dit(`${m.nom}\n${m.libelle}`)}"` : ` data-bulle="${esc(nomDite(m))}"`;
  return `<div class="riv${r.muette ? ' muet' : ''}" data-testid="machine" data-cle="machine ${esc(m.nom)}" role="group" aria-labelledby="${id}" style="--n:${rangs}">`
    + `<div class="mach"><h3 id="${id}"${materiel}>${esc(nomDite(m))}</h3><div>${r.depasse ? `<b class="j">${dit(r.texte)}</b>` : dit(r.texte)}</div><div>${etatDeMachine(m, r, o)}</div></div>`
    + `${places}${finDeRiviere(m, r, coupe, o)}${o.rienEnTests ? '<div class="dit vide tests" style="--r:1">Rien ici</div>' : ''}</div>`;
}
