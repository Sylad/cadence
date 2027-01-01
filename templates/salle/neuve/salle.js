// L1349 : la page neuve de la salle des machines, sous /neuve/ (docs/salle.md, « The new page »). Elle reçoit la vue par /flux et la dessine ; rien n'y est
// compté : lots, totaux, phrases et rivières viennent du serveur. Ici : l'état de la page (heure, coupure, mouvement, lot choisi, détail) et le rendu.
import { accorder } from './accorder.mjs';
import { fermerBulle, suivreBulle } from './bulle.mjs';
import { detail } from './detail.mjs';
import { dessinerEau } from './eau.mjs';
import { suivreLeFlux } from './flux.mjs';
import { disposition, partager } from './rangees.mjs';
import { NB, pluriel } from './textes.mjs';
import { horloge, machinesDe, page } from './zones.mjs';

const salle = document.getElementById('salle'), dialogue = document.getElementById('detail'), REDUIT = matchMedia('(prefers-reduced-motion: reduce)');
const CLE_MOUVEMENT = 'salle.mouvement';
/** Le réglage retenu ; un navigateur sans stockage garde le mouvement. */
const lireArret = () => { try { return localStorage.getItem(CLE_MOUVEMENT) === 'arrete'; } catch { return false; } };
const retenirArret = (oui) => { try { localStorage.setItem(CLE_MOUVEMENT, oui ? 'arrete' : 'en-marche'); } catch { /* sans stockage, le réglage vaut pour cette page */ } };

let vue = {}, vues = 0, decalage = 0, entendu = Date.now(), coupure = null, arrete = lireArret(), choisi = null, ouvert = null, minute = -1;
/** L'heure du serveur : celle de sa dernière vue, avancée par l'horloge de la page. */
const maintenant = () => Date.now() + decalage;
const etat = () => ({ horloge: maintenant(), maintenant: coupure?.gele ?? maintenant(), coupee: coupure?.depuis ?? null, recue: vues > 0, arrete, secondes: !arrete && !REDUIT.matches,
  choisi, disposition: disposition() });
const tousDe = (s) => [...salle.querySelectorAll(s)];

/** « À regarder » ne montre que des entrées entières, les autres sont comptées ; un texte coupé à ses lignes permises s'ouvre par « Tout lire » ; les événements prennent la hauteur qui reste, 4 au moins en colonnes. */
function couperLeTexte(d) {
  const evs = tousDe('.evenements li'), entrees = tousDe('#reg li'), plus = salle.querySelector('#regplus');
  const bas = (e) => e.getBoundingClientRect().bottom;
  evs.forEach((l, i) => { l.hidden = i >= 4; });
  let n = entrees.length;
  if (d.fixe) for (const zone = bas(salle.querySelector('.g1')); n > 1 && bas(entrees[n - 1]) > zone;) entrees[--n].hidden = true;
  const coupe = tousDe('#reg li:not([hidden]) .texte').some((t) => t.scrollHeight > t.clientHeight + 1);
  const mot = n < entrees.length ? `et${NB}${pluriel(entrees.length - n, 'autre')}` : coupe ? 'Tout lire' : '';
  if (plus.textContent !== mot) plus.textContent = mot;
  plus.hidden = !mot;
  const fond = bas(salle.querySelector('.g2')) - 12;
  if (d.bande) for (const l of evs.slice(4)) { l.hidden = false; if (bas(l) > fond) { l.hidden = true; break; } }
}

function rendreLeDetail() {
  const d = ouvert && detail(ouvert, vue, etat().maintenant);
  if (d) accorder(dialogue, `<div class="ligne"><h2 id="dt">${d.titre}</h2><button type="button" class="fermer" data-ferme>Fermer</button></div>${d.corps}`);
  return !!d;
}

function rendre() {
  const e = etat(), machines = machinesDe(vue), r = parseFloat(getComputedStyle(document.documentElement).fontSize) / 10;
  const { rangs, deborde } = partager(machines.map((x) => x.cartes.length + (x.r.libres ?? 0)), e.disposition, innerHeight, r);
  minute = Math.floor(e.horloge / 60_000);
  document.body.classList.toggle('stop', arrete);
  document.body.classList.toggle('fige', !!coupure);
  salle.classList.toggle('deborde', deborde);
  accorder(salle, page(vue, e, machines, rangs));
  couperLeTexte(e.disposition);
  const lots = vue.lots ?? [];
  dessinerEau(salle, e.disposition, { ratee: !!vue.totaux?.entree.ratees, active: lots.some((l) => l.actif), correction: lots.some((l) => l.colonne === 'correction') });
  rendreLeDetail();
  suivreBulle();
}
let prevu = 0;
const rendreBientot = () => { prevu ||= requestAnimationFrame(() => { prevu = 0; rendre(); }); };

suivreLeFlux({
  vue: (v) => { vue = v; decalage = Date.parse(v.maintenant) - Date.now(); vues++; rendre(); },
  vie: () => { entendu = Date.now(); if (coupure) { coupure = null; rendre(); } },
  coupure: () => { coupure = { depuis: entendu + decalage, gele: maintenant() }; rendre(); },
});
/** Chaque seconde l'heure ; chaque minute, les durées et les barres. */
setInterval(() => {
  if (Math.floor(maintenant() / 60_000) !== minute) rendre();
  else if (etat().secondes) accorder(salle.querySelector('.heure'), horloge(etat()));
}, 1000);

document.addEventListener('click', (ev) => {
  const e = ev.target;
  if (e.closest('#mouv')) { arrete = !arrete; retenirArret(arrete); rendre(); return; }
  if (e.closest('[data-ferme]')) { dialogue.close(); return; }
  const ouvre = e.closest('[data-ouvre]'), lot = e.closest('.lot[aria-pressed]');
  if (ouvre) {
    ouvert = ouvre.dataset.ouvre;
    if (rendreLeDetail()) { fermerBulle(); dialogue.showModal(); } else ouvert = null;
  } else if (lot) {
    choisi = choisi === lot.dataset.cle ? null : lot.dataset.cle;
    if (ev.detail === 0) fermerBulle(); // au clavier, la carte choisie se voit entière
    rendre();
  }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  if (fermerBulle()) ev.preventDefault(); // Échap ferme d'abord la bulle, puis le détail, puis rend le choix
  else if (!dialogue.open && choisi) { choisi = null; rendre(); }
});
dialogue.addEventListener('close', () => { ouvert = null; });
REDUIT.addEventListener('change', rendre);
addEventListener('resize', rendreBientot);
new ResizeObserver(rendreBientot).observe(salle);
document.fonts.ready.then(rendre);
rendre();

/** Pour les tests : combien de vues ont été dessinées. */
window.salleEtat = () => ({ vues });
