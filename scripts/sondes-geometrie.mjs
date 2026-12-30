// Sondes d'interaction, géométrie au repos (L1252, issue #97) : deux contrôles dont les boîtes se coupent (cible ambiguë au clic) et le contour d'un
// élément (bordure, outline, anneau de box-shadow) qui passe sur un contrôle ou une icône ; l'écart entre le contour d'un groupe et ce qu'il entoure.
// Les fonctions sg* sont recopiées telles quelles dans la page (scriptGeometrie) : elles s'appellent par leur nom et ne lisent que les constantes
// recopiées avec elles. sgAlpha, sgAnneaux, sgBandes, sgCroise et sgEcart ne touchent pas au DOM : testées aussi sans navigateur.
// La partie Node rend les constats et les lignes du compte rendu. Méthode et seuils : docs/sondes-interaction.md#4-geometry-at-rest.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Ce qu'on peut cliquer ou remplir : une cible au sens de WCAG 2.5.8. */
const CIBLES = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],'
  + '[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=slider],[role=combobox],[role=textbox],'
  + '[role=spinbutton],[tabindex]:not([tabindex="-1"])';
/** Une icône : un svg (le plus externe), une image, un rôle img, un <i> vide (police d'icônes), une ligature Material. */
const ICONES = 'svg,img,[role=img],i,.material-icons,.material-icons-outlined,.material-symbols-outlined,.material-symbols-rounded,.material-symbols-sharp';
const LIGATURES = '.material-icons,.material-icons-outlined,.material-symbols-outlined,.material-symbols-rounded,.material-symbols-sharp';
/** Au-delà de ce côté (px), une image n'est plus une icône (une photo pleine largeur dans une carte bordée n'est pas mesurée). */
const ICONE_MAX = 64;

/** Ce qu'on remplit : son texte et sa valeur sont la saisie de quelqu'un, jamais recopiés dans le rapport (revue L1252). Un bouton `input` n'en est pas. */
const SAISIES = 'input:not([type=button]):not([type=submit]):not([type=reset]):not([type=image]),textarea,select,[contenteditable]:not([contenteditable=false]),'
  + '[role=textbox],[role=searchbox],[role=combobox],[role=spinbutton]';

const COTES = [['haut', 'Top'], ['droite', 'Right'], ['bas', 'Bottom'], ['gauche', 'Left']];

function sgArrondi(v) {
  return Math.round(v * 10) / 10;
}

/** L'opacité d'une couleur calculée : 0 pour transparent, le quatrième terme de rgba(…), le terme après « / » (color(), oklch()), 1 sinon. */
function sgAlpha(c) {
  if (!c || c === 'transparent') return 0;
  const barre = c.lastIndexOf('/');
  if (barre >= 0) return parseFloat(c.slice(barre + 1)) / (c.slice(barre + 1).includes('%') ? 100 : 1);
  if (!c.startsWith('rgba(')) return 1;
  const termes = c.slice(5, -1).split(',');
  return termes.length === 4 ? parseFloat(termes[3]) : 1;
}

/** Les ombres d'un box-shadow calculé, séparées aux virgules hors parenthèses (`rgba(0, 0, 0, 0.5) 0px 0px 0px 2px, …`). */
function sgOmbres(bs) {
  const out = [];
  let prof = 0;
  let debut = 0;
  for (let i = 0; i < bs.length; i++) {
    if (bs[i] === '(') prof++;
    else if (bs[i] === ')') prof--;
    else if (bs[i] === ',' && prof === 0) {
      out.push(bs.slice(debut, i));
      debut = i + 1;
    }
  }
  return [...out, bs.slice(debut)];
}

/** Une ombre : sa couleur (la fonction `xxx(…)`, sinon opaque), ses longueurs en px dans l'ordre (x, y, flou, étendue), inset. */
function sgOmbre(t) {
  const ferme = t.indexOf(')');
  const ouvre = ferme > 0 ? t.lastIndexOf(' ', t.lastIndexOf('(', ferme)) + 1 : -1;
  const couleur = ferme > 0 ? t.slice(ouvre, ferme + 1) : '';
  const mots = (ferme > 0 ? t.slice(0, ouvre) + ' ' + t.slice(ferme + 1) : t).split(' ').filter(Boolean);
  const n = mots.filter((m) => m.endsWith('px')).map(parseFloat);
  return { x: n[0] || 0, y: n[1] || 0, flou: n[2] || 0, etendue: n[3] || 0, inset: mots.includes('inset'), alpha: couleur ? sgAlpha(couleur) : 1 };
}

/** Les anneaux d'un box-shadow calculé : ombres sans décalage ni flou, d'étendue > 0 et visibles (un anneau de focus, `0 0 0 2px`). */
function sgAnneaux(bs) {
  if (!bs || bs === 'none') return [];
  return sgOmbres(bs).map(sgOmbre).filter((a) => a.x === 0 && a.y === 0 && a.flou === 0 && a.etendue > 0 && a.alpha > 0);
}

/** La bande d'un côté de la boîte de bordure `b`, entre les profondeurs `de` et `a` comptées vers l'intérieur depuis le bord (négatif : dehors). */
function sgBande(b, cote, de, a, sorte) {
  const r = { cote, sorte, epaisseur: a - de };
  if (cote === 'haut') return { ...r, x1: b.x1 + de, x2: b.x2 - de, y1: b.y1 + de, y2: b.y1 + a };
  if (cote === 'bas') return { ...r, x1: b.x1 + de, x2: b.x2 - de, y1: b.y2 - a, y2: b.y2 - de };
  if (cote === 'gauche') return { ...r, y1: b.y1 + de, y2: b.y2 - de, x1: b.x1 + de, x2: b.x1 + a };
  return { ...r, y1: b.y1 + de, y2: b.y2 - de, x1: b.x2 - a, x2: b.x2 - de };
}

/**
 * Les bandes du contour d'un élément : sa bordure côté par côté (largeur > 0, style ni none ni hidden, couleur visible), son outline (décalé de
 * outline-offset) et les anneaux de son box-shadow (dehors, ou dedans sous la bordure pour inset). `b` : boîte de bordure, `st` : style calculé.
 */
function sgBandes(b, st) {
  const out = [];
  const larg = (cote) => parseFloat(st['border' + cote + 'Width']) || 0;
  for (const [cote, Cote] of COTES) {
    const style = st['border' + Cote + 'Style'];
    if (larg(Cote) > 0 && style !== 'none' && style !== 'hidden' && sgAlpha(st['border' + Cote + 'Color']) > 0) out.push(sgBande(b, cote, 0, larg(Cote), 'bordure'));
  }
  const ow = parseFloat(st.outlineWidth) || 0;
  if (ow > 0 && st.outlineStyle !== 'none' && sgAlpha(st.outlineColor) > 0) {
    const d = parseFloat(st.outlineOffset) || 0;
    for (const [cote] of COTES) out.push(sgBande(b, cote, -(d + ow), -d, 'outline'));
  }
  for (const a of sgAnneaux(st.boxShadow)) {
    for (const [cote, Cote] of COTES) out.push(a.inset ? sgBande(b, cote, larg(Cote), larg(Cote) + a.etendue, 'anneau') : sgBande(b, cote, -a.etendue, 0, 'anneau'));
  }
  return out;
}

/**
 * Une bande passe sur la boîte `r` quand elles se coupent sur au moins 1 px d'épaisseur (toute l'épaisseur d'une bande plus fine) et sur plus de
 * `seuil` px de long : un contact au demi-pixel n'en est pas un. Rend la longueur et l'épaisseur coupées, ou null.
 */
function sgCroise(bande, r, seuil) {
  const l = Math.min(bande.x2, r.x2) - Math.max(bande.x1, r.x1);
  const h = Math.min(bande.y2, r.y2) - Math.max(bande.y1, r.y1);
  if (l <= 0 || h <= 0) return null;
  const horizontale = bande.cote === 'haut' || bande.cote === 'bas';
  const travers = horizontale ? h : l;
  const long = horizontale ? l : h;
  if (travers < Math.min(1, bande.epaisseur) - 0.01 || long <= seuil) return null;
  return { longueur: sgArrondi(long), epaisseur: sgArrondi(travers) };
}

/** L'écart entre une bande et une boîte qu'elle entoure : la distance de la boîte au bord intérieur de la bande ; négatif, la boîte est dessus ou au-delà. */
function sgEcart(bande, r) {
  if (bande.cote === 'haut') return r.y1 - bande.y2;
  if (bande.cote === 'bas') return bande.y1 - r.y2;
  if (bande.cote === 'gauche') return r.x1 - bande.x2;
  return bande.x1 - r.x2;
}

/** Visible : rendu, ni caché ni transparent (opacity 0, un input recouvert par une case dessinée n'est pas une cible vue). */
function sgVu(el) {
  if (!el.checkVisibility) return true;
  return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}

/**
 * La zone où l'élément est peint : l'intersection des boîtes de remplissage de ses ancêtres qui ne laissent pas déborder, axe par axe (html et body
 * exceptés : leur overflow passe à la fenêtre ; un élément fixe échappe à ceux d'au-dessus).
 */
function sgClip(el, sauf = null) {
  const c = { x1: -Infinity, y1: -Infinity, x2: Infinity, y2: Infinity };
  let fixe = getComputedStyle(el).position === 'fixed';
  for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement && !fixe; a = a.parentElement) {
    const st = getComputedStyle(a);
    fixe = st.position === 'fixed';
    const r = a.getBoundingClientRect();
    // `sauf` : le groupe dont on mesure le contour ; ce qu'il rogne sans défiler (hidden, clip) est coupé par son bord, et compte (revue L1252)
    // sauf s'il tronque exprès (ellipsis en largeur, line-clamp en hauteur) : rien ne passe alors sous son bord
    const rogne = (o, tronque) => o !== 'visible' && !(a === sauf && sgCoupeSansDefiler(o) && !tronque);
    if (rogne(st.overflowX, st.textOverflow !== 'clip')) {
      c.x1 = Math.max(c.x1, r.left + parseFloat(st.borderLeftWidth));
      c.x2 = Math.min(c.x2, r.right - parseFloat(st.borderRightWidth));
    }
    if (rogne(st.overflowY, !!st.webkitLineClamp && st.webkitLineClamp !== 'none')) {
      c.y1 = Math.max(c.y1, r.top + parseFloat(st.borderTopWidth));
      c.y2 = Math.min(c.y2, r.bottom - parseFloat(st.borderBottomWidth));
    }
  }
  return c;
}

/** Un overflow qui coupe sans défiler : ce qui dépasse n'est pas atteignable, il est perdu au bord du conteneur. */
function sgCoupeSansDefiler(o) {
  return o === 'hidden' || o === 'clip';
}

function sgCouper(b, c) {
  return { x1: Math.max(b.x1, c.x1), y1: Math.max(b.y1, c.y1), x2: Math.min(b.x2, c.x2), y2: Math.min(b.y2, c.y2) };
}

/** Les boîtes d'un élément (une par ligne pour un lien coupé en deux), rognées par ses ancêtres (sgClip) ; les boîtes toutes rognées disparaissent. */
function sgBoites(el, clip = sgClip(el)) {
  return [...el.getClientRects()].map((r) => sgCouper({ x1: r.left, y1: r.top, x2: r.right, y2: r.bottom }, clip)).filter((b) => b.x2 > b.x1 && b.y2 > b.y1);
}

/** La boîte de contenu d'un contrôle d'une seule boîte (sans bordure ni remplissage) : la bordure d'un onglet posée à -1 px sur la ligne n'est pas son contenu. */
function sgContenu(el, boites) {
  if (boites.length !== 1) return boites;
  const st = getComputedStyle(el);
  const p = (cote) => (parseFloat(st['border' + cote + 'Width']) || 0) + (parseFloat(st['padding' + cote]) || 0);
  const b = boites[0];
  const c = { x1: b.x1 + p('Left'), x2: b.x2 - p('Right'), y1: b.y1 + p('Top'), y2: b.y2 - p('Bottom') };
  return c.x2 > c.x1 && c.y2 > c.y1 ? [c] : [];
}

function sgUnion(rs) {
  const bord = (k, f) => f(...rs.map((r) => r[k]));
  return { x1: bord('x1', Math.min), y1: bord('y1', Math.min), x2: bord('x2', Math.max), y2: bord('y2', Math.max) };
}

/** Un champ de saisie, ou ce qui est dedans (un lien d'un contenteditable, l'affichage d'un combobox). */
function sgSaisie(el) {
  return !!el.isContentEditable || !!el.closest(SAISIES);
}

/** Le texte d'un élément (innerText) sans celui des saisies qu'il contient : un <label> autour d'un select, le cadre d'un éditeur. */
function sgTexte(el) {
  if (sgSaisie(el)) return '';
  if (!el.querySelector(SAISIES)) return el.innerText || '';
  let t = '';
  for (const n of el.childNodes) {
    if (n.nodeType === 3) t += n.textContent;
    if (n.nodeType !== 1) continue;
    const st = getComputedStyle(n);
    if (st.display === 'none' || st.visibility === 'hidden') continue;
    const bord = n.tagName !== 'BR' && (st.display === 'inline' || st.display === 'contents') ? '' : ' ';
    t += bord + sgTexte(n) + bord;
  }
  return t;
}

const sgNet = (t) => String(t || '').replace(/\s+/g, ' ').trim();

/** Ce que portent le champ de `el`, les champs qu'il contient et les mots de passe de la page : un libellé qui le reprend (title, aria-label) est écarté. */
function sgValeurs(el) {
  const champs = [el.closest(SAISIES), ...el.querySelectorAll(SAISIES), ...document.querySelectorAll('input[type=password]')];
  return champs.filter((c) => c && !c.matches('input[type=checkbox],input[type=radio]'))
    .flatMap((c) => (c.tagName === 'SELECT' ? [...c.selectedOptions].flatMap((o) => [o.text, o.value]) : [typeof c.value === 'string' ? c.value : c.innerText]))
    .map((v) => sgNet(v).toLowerCase()).filter(Boolean);
}

/** `nom` reprend la valeur `v` : il l'est, ou la contient (à partir de 3 signes : « 1 » est aussi dans « Adresse 1 »). */
function sgReprend(nom, v) {
  return nom.toLowerCase() === v || (v.length >= 3 && nom.toLowerCase().includes(v));
}

/** Le libellé ou le nom d'un élément, jamais une saisie ; vide, sgDecrire le désigne par son sélecteur. */
function sgNom(el) {
  const titre = el.querySelector && el.querySelector(':scope > title');
  const lab = el.labels && el.labels[0];
  const candidats = [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('alt'), titre && titre.textContent, lab && sgTexte(lab),
    sgTexte(el), el.matches('input[type=button],input[type=submit],input[type=reset]') && el.value, el.getAttribute('placeholder'),
    sgSaisie(el) && el.getAttribute('name')];
  const valeurs = sgValeurs(el);
  return (candidats.map(sgNet).find((t) => t && !valeurs.some((v) => sgReprend(t, v))) || '').slice(0, 40);
}

/** Balise, #id ou première classe, nom ; une icône sans nom prend celui du contrôle qui la porte. Deux homonymes se distinguent par leur boîte. */
function sgDecrire(el) {
  const classe = (el.getAttribute('class') || '').trim().split(/\s+/)[0];
  const quoi = el.tagName.toLowerCase() + (el.id ? '#' + el.id : classe ? '.' + classe : '');
  const nom = sgNom(el);
  if (nom) return `${quoi} « ${nom} »`;
  const porteur = el.parentElement && el.parentElement.closest(CIBLES);
  return porteur && sgNom(porteur) ? `${quoi} dans « ${sgNom(porteur)} »` : quoi;
}

function sgBoite(b) {
  return [sgArrondi(b.x1), sgArrondi(b.y1), sgArrondi(b.x2 - b.x1), sgArrondi(b.y2 - b.y1)];
}

/** Une icône à mesurer : le svg le plus externe, un <i> vide ou une ligature Material, au plus ICONE_MAX px de côté. */
function sgEstIcone(el, boites) {
  if (el.ownerSVGElement) return false;
  if (el.tagName === 'I' && !el.matches(LIGATURES) && (el.children.length || el.textContent.trim())) return false;
  const u = sgUnion(boites);
  return Math.max(u.x2 - u.x1, u.y2 - u.y1) <= ICONE_MAX;
}

/** Les contrôles et les icônes visibles, chacun avec ses boîtes rognées. */
function sgCollecter() {
  const cibles = [];
  const icones = [];
  for (const el of document.querySelectorAll(CIBLES)) {
    const boites = sgVu(el) ? sgBoites(el) : [];
    if (boites.length) cibles.push({ el, boites, contenu: sgContenu(el, boites), enLigne: getComputedStyle(el).display === 'inline', icone: false });
  }
  for (const el of document.querySelectorAll(ICONES)) {
    if (el.matches(CIBLES)) continue; // un svg ou une image cliquable est déjà un contrôle : compté une fois
    const boites = sgVu(el) ? sgBoites(el) : [];
    if (boites.length && sgEstIcone(el, boites)) icones.push({ el, boites, contenu: boites, icone: true });
  }
  return { cibles, icones };
}

/** La plus grande coupe entre deux listes de boîtes, ou null ; `exempte(a, b)` écarte une paire de boîtes. */
function sgCoupe(as, bs, exempte = null) {
  let pire = null;
  for (const a of as) {
    for (const b of bs) {
      if (exempte && exempte(a, b)) continue;
      const l = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
      const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
      if (l > 0 && h > 0 && (!pire || l * h > pire.l * pire.h)) pire = { l, h };
    }
  }
  return pire;
}

/**
 * Deux boîtes de deux lignes voisines d'un texte : aucun des deux milieux n'est dans la hauteur de l'autre. Deux contrôles en ligne ainsi empilés se
 * touchent par l'interligne (exemption « inline » de WCAG 2.5.8) ; sur la même ligne, le milieu de la plus petite est dans la hauteur de l'autre,
 * même quand les tailles de police diffèrent (le milieu de la grande, lui, peut être au-dessus de la petite : revue L1252).
 */
function sgEmpilees(a, b) {
  const hors = (r, s) => (s.y1 + s.y2) / 2 <= r.y1 || (s.y1 + s.y2) / 2 >= r.y2;
  return hors(a, b) && hors(b, a);
}

/**
 * Les paires de contrôles sans lien de parenté dont les boîtes se coupent sur plus de `seuil` px dans les deux sens. Deux contrôles en ligne n'en
 * sont exemptés que pour leurs boîtes de deux lignes voisines (sgEmpilees) : sur une même ligne, deux boutons ARIA qui se couvrent comptent (revue L1252).
 */
function sgChevauchements(cibles, seuil) {
  const out = [];
  for (let i = 0; i < cibles.length; i++) {
    for (let j = i + 1; j < cibles.length; j++) {
      const a = cibles[i];
      const b = cibles[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const x = sgCoupe(a.boites, b.boites, a.enLigne && b.enLigne ? sgEmpilees : null);
      if (x && x.l > seuil && x.h > seuil) {
        out.push({ elA: a.el, elB: b.el, a: sgDecrire(a.el), boiteA: sgBoite(sgUnion(a.boites)), b: sgDecrire(b.el), boiteB: sgBoite(sgUnion(b.boites)),
          largeur: sgArrondi(x.l), hauteur: sgArrondi(x.h) });
      }
    }
  }
  return out;
}

/**
 * Les cibles qu'un contour peut couper : ni l'élément lui-même, ni un de ses ancêtres, ni ce qui est dans la légende de son fieldset, ni un
 * contrôle dont la boîte coupe déjà la sienne (`deja`, ses paires de chevauchement : la même coupe, déjà un constat).
 */
function sgVoisines(el, toutes, deja) {
  const legende = el.tagName === 'FIELDSET' ? el.querySelector(':scope > legend') : null;
  const paires = deja.get(el);
  return toutes.filter((t) => t.el !== el && !t.el.contains(el) && !(legende && legende.contains(t.el)) && !(paires && paires.has(t.el)));
}

/** Les bandes rognées par les ancêtres de l'élément (`clip`), comme elles sont peintes ; une bande toute rognée disparaît. */
function sgRogner(bandes, clip) {
  return bandes.map((b) => ({ ...b, ...sgCouper(b, clip) })).filter((b) => b.x2 > b.x1 && b.y2 > b.y1);
}
/** Le pire passage de chaque bande de `bandes` sur la cible `t` (sa boîte de contenu pour un contrôle, toute sa boîte pour une icône), ou null. */
function sgPassage(bandes, t, seuil) {
  let pire = null;
  for (const bande of bandes) {
    for (const r of t.contenu) {
      // le contour d'un lien en ligne touche par l'interligne le contrôle en ligne de la ligne voisine, comme leurs boîtes (sgEmpilees)
      if (t.enLigne && bande.ligne && sgEmpilees(bande.ligne, r)) continue;
      const c = sgCroise(bande, r, seuil);
      if (c && (!pire || c.longueur > pire.longueur)) pire = { ...c, cote: bande.cote, sorte: bande.sorte };
    }
  }
  return pire;
}

/**
 * Un contour fermé (quatre côtés) qui entoure au moins deux contrôles ou icônes est un groupe : son écart le plus petit, mesuré jusqu’à la boîte
 * entière de chaque membre (bordure comprise : l’écart vu), et à quoi.
 */
function sgGroupe(el, bandes, voisines) {
  if (new Set(bandes.map((b) => b.cote)).size < 4) return null;
  const membres = voisines.filter((t) => el.contains(t.el));
  if (membres.length < 2) return null;
  let ecart = Infinity;
  let proche = null;
  for (const t of membres) {
    for (const r of t.boites) {
      for (const bande of bandes) {
        const e = sgEcart(bande, r);
        if (e < ecart) { ecart = e; proche = t; }
      }
    }
  }
  if (!proche) return null;
  return { groupe: sgDecrire(el), boite: sgBoite(sgUnion(sgBoites(el))), ecart: sgArrondi(ecart), proche: sgDecrire(proche.el), membres: membres.length };
}

/**
 * Les bandes d'un élément en ligne, une boîte par ligne (`rects`, de getClientRects) : par défaut (box-decoration-break: slice), la bordure et
 * l'anneau de gauche ne sont peints que sur la première boîte, ceux de droite sur la dernière (l'inverse en rtl) ; `clone` les peint sur chacune.
 * Chaque bande porte le numéro de sa boîte (`frag`).
 */
function sgBandesEnLigne(rects, st) {
  const clone = (st.boxDecorationBreak || st.webkitBoxDecorationBreak) === 'clone';
  const rtl = st.direction === 'rtl';
  const out = [];
  rects.forEach((r, i) => {
    const premiere = i === (rtl ? rects.length - 1 : 0);
    const derniere = i === (rtl ? 0 : rects.length - 1);
    for (const b of sgBandes(r, st)) {
      const coupee = b.sorte !== 'outline' && !clone && ((b.cote === 'gauche' && !premiere) || (b.cote === 'droite' && !derniere));
      if (!coupee) out.push({ ...b, frag: i });
    }
  });
  return out;
}

/**
 * Les bandes peintes du contour d'un élément, rognées par ses ancêtres, et son nombre de boîtes (une par ligne pour un élément en ligne : un span
 * bordé autour d'icônes plus hautes que le texte a son contour mesuré, revue L1252) ; aucune bande pour un élément sans contour, invisible ou d'un svg.
 */
function sgContourDe(el) {
  const rien = { bandes: [], fragments: 0 };
  if (el.ownerSVGElement) return rien;
  const st = getComputedStyle(el);
  if (st.display === 'contents' || st.display === 'none') return rien;
  const rects = st.display === 'inline'
    ? [...el.getClientRects()].map((r) => ({ x1: r.left, y1: r.top, x2: r.right, y2: r.bottom }))
    : [(({ left, top, right, bottom }) => ({ x1: left, y1: top, x2: right, y2: bottom }))(el.getBoundingClientRect())];
  const tracees = sgBandesEnLigne(rects, st);
  if (!tracees.length || !sgVu(el)) return rien;
  const clip = sgClip(el);
  const bandes = st.display === 'inline' ? tracees.map((b) => ({ ...b, ligne: rects[b.frag] })) : tracees;
  return sgBoites(el, clip).length ? { bandes: sgRogner(bandes, clip), fragments: rects.length } : rien;
}

/**
 * Une cible telle que la voit le contour de `el` : si `el` rogne sans défiler (overflow hidden ou clip) et la contient, ses boîtes ne sont pas
 * rognées par `el` — ce qui dépasse est coupé par le bord du contour, à mesurer (revue L1252) ; une liste qui défile garde ses éléments rognés.
 */
function sgVueDe(el, t) {
  const st = getComputedStyle(el);
  if (!el.contains(t.el) || !(sgCoupeSansDefiler(st.overflowX) || sgCoupeSansDefiler(st.overflowY))) return t;
  const boites = sgBoites(t.el, sgClip(t.el, el));
  return { ...t, boites, contenu: t.icone ? boites : sgContenu(t.el, boites) };
}

/** Ce qu'un contour fait à ses voisines : un passage par contrôle ou icône traversé, et l'écart du groupe s'il n'a qu'une boîte. */
function sgContourSur(el, bandes, fragments, voisines, seuil) {
  const contour = { contour: sgDecrire(el), boiteContour: sgBoite(sgUnion(sgBoites(el))) };
  const traversees = [];
  for (const t of voisines) {
    const p = sgPassage(bandes, t, seuil);
    if (p) traversees.push({ ...contour, quoi: t.icone ? 'icône' : 'contrôle', cible: sgDecrire(t.el), boiteCible: sgBoite(sgUnion(t.boites)), ...p });
  }
  return { traversees, groupe: fragments === 1 ? sgGroupe(el, bandes, voisines) : null };
}

/** Les contours de la page : chaque passage d'un contour sur un contrôle ou une icône, et l'écart de chaque groupe (contour d'une seule boîte). */
function sgContours(cibles, icones, seuil, deja) {
  const toutes = [...cibles, ...icones];
  const traversees = [];
  const groupes = [];
  for (const el of document.body.querySelectorAll('*')) {
    const { bandes, fragments } = sgContourDe(el);
    if (!bandes.length) continue;
    const voisines = sgVoisines(el, toutes, deja).map((t) => sgVueDe(el, t));
    const r = sgContourSur(el, bandes, fragments, voisines, seuil);
    traversees.push(...r.traversees);
    if (r.groupe) groupes.push(r.groupe);
  }
  return { traversees, groupes };
}

/** Toute la mesure, en une seule tâche de la page : ce qui est lu est un même état du DOM, même si la page change à la minuterie. */
function sgMesurer(seuil) {
  const { cibles, icones } = sgCollecter();
  const chevauchements = sgChevauchements(cibles, seuil);
  const deja = new Map();
  for (const c of chevauchements) {
    for (const [x, y] of [[c.elA, c.elB], [c.elB, c.elA]]) deja.set(x, (deja.get(x) || new Set()).add(y));
    delete c.elA;
    delete c.elB;
  }
  const { traversees, groupes } = sgContours(cibles, icones, seuil, deja);
  groupes.sort((a, b) => a.ecart - b.ecart);
  return {
    controles: cibles.length, icones: icones.length, nChevauchements: chevauchements.length, nTraversees: traversees.length, nGroupes: groupes.length,
    // une ligne par mesure, sans plafond : la 31e carte d'une liste a sa ligne comme la première (revue L1252)
    chevauchements, traversees, groupes,
  };
}

const FONCTIONS = [sgArrondi, sgAlpha, sgOmbres, sgOmbre, sgAnneaux, sgBande, sgBandes, sgCroise, sgEcart, sgVu, sgClip, sgCoupeSansDefiler, sgCouper,
  sgBoites, sgContenu, sgUnion, sgNom, sgDecrire, sgBoite, sgEstIcone, sgCollecter, sgCoupe, sgEmpilees, sgChevauchements, sgVoisines, sgRogner,
  sgPassage, sgGroupe, sgBandesEnLigne, sgContourDe, sgVueDe, sgContourSur, sgContours, sgMesurer];

/** Les fonctions pures, pour les tests sans navigateur : les mêmes que celles recopiées dans la page. */
export const pures = { sgAlpha, sgAnneaux, sgBandes, sgBandesEnLigne, sgCroise, sgEcart, sgEmpilees, sgRogner, sgCouper };

/** Ce qui tient une saisie hors du rapport, à recopier dans une page : partagé avec les sondes de clic (scripts/sondes-page.mjs, L1314). */
export const SOURCE_SAISIES = `const SAISIES = ${JSON.stringify(SAISIES)}; const sgNet = ${sgNet.toString()};
${[sgSaisie, sgTexte, sgValeurs, sgReprend].map((f) => f.toString()).join('\n')}`;

/** L'expression évaluée dans la page : les constantes, les fonctions, puis la mesure. */
export function scriptGeometrie(seuil) {
  return `(() => {
const CIBLES = ${JSON.stringify(CIBLES)};
const ICONES = ${JSON.stringify(ICONES)};
const LIGATURES = ${JSON.stringify(LIGATURES)};
const ICONE_MAX = ${ICONE_MAX};
${SOURCE_SAISIES}
const COTES = ${JSON.stringify(COTES)};
${FONCTIONS.map((f) => f.toString()).join('\n')}
return sgMesurer(${Number(seuil)});
})()`;
}

/**
 * La mesure sur la page ouverte, au repos, avant tout clic. Une page qui navigue ou se ferme pendant la mesure ne la rend pas : la géométrie est
 * alors « non mesurée » (passe partielle), jamais « aucun constat ».
 */
export async function mesurerGeometrie(page, seuil) {
  try {
    return await page.evaluate(scriptGeometrie(seuil));
  } catch (e) {
    return { nonMesure: `mesure interrompue : ${String(e?.message ?? e).split('\n')[0]}` };
  }
}

/**
 * Écrit une capture `<base>.png` dans `dossier` sans jamais écraser une capture déjà là : l'ux-reviewer passe le même dossier à chaque page et
 * largeur, et un rapport déjà écrit cite sa capture (revue L1252) ; prise, la suivante est `<base>-2.png`, puis -3… (`wx` : même entre deux
 * passes qui écrivent en même temps). Rend le chemin écrit.
 */
export function ecrireCapture(dossier, base, octets) {
  mkdirSync(dossier, { recursive: true });
  for (let n = 1; ; n++) {
    const chemin = join(dossier, `${base}${n > 1 ? `-${n}` : ''}.png`);
    try {
      writeFileSync(chemin, octets, { flag: 'wx' });
      return chemin;
    } catch (e) {
      if (e?.code !== 'EEXIST') throw e;
    }
  }
}

const boite = (b) => `[x ${b[0]}, y ${b[1]}, ${b[2]}×${b[3]}]`;
const COTE_DE = { haut: 'du haut', bas: 'du bas', gauche: 'de gauche', droite: 'de droite' };
const SORTE_DE = { bordure: 'sa bordure', outline: 'son outline', anneau: 'son anneau (box-shadow)' };
const QUOI_DE = { 'icône': "l'icône", 'contrôle': 'le contrôle' };

/** Les constats de la géométrie : un par paire de contrôles qui se coupent, un par contour qui passe sur un contrôle ou une icône. Pur. */
export function constatsGeometrie(g) {
  if (!g || g.nonMesure) return [];
  const out = (g.chevauchements ?? []).map((c) => ({ ou: `${c.a} ${boite(c.boiteA)} et ${c.b} ${boite(c.boiteB)}`, type: 'chevauchement', valeur: c.largeur * c.hauteur,
    texte: `les boîtes de deux contrôles se coupent sur ${c.largeur}×${c.hauteur} px : cible ambiguë au clic (WCAG 2.5.8)` }));
  for (const t of g.traversees ?? []) {
    out.push({ ou: `contour de ${t.contour} ${boite(t.boiteContour)}`, type: 'contour', valeur: t.longueur,
      texte: `${SORTE_DE[t.sorte]} ${COTE_DE[t.cote]} passe sur ${QUOI_DE[t.quoi]} ${t.cible} ${boite(t.boiteCible)} sur ${t.longueur} px (${t.epaisseur} px d'épaisseur)` });
  }
  return out;
}

/** Les lignes de mesure : les comptes, puis une ligne par groupe à contour (écart le plus petit d'abord), constat ou non. Pur. */
export function lignesGeometrie(g) {
  if (!g) return [];
  if (g.nonMesure) return [`  géométrie : non mesurée (${g.nonMesure})`];
  const out = [`  géométrie : ${g.controles} contrôle(s), ${g.icones} icône(s), ${g.nChevauchements} chevauchement(s), ${g.nTraversees} contour(s) sur un contrôle ou une icône, `
    + `${g.nGroupes} groupe(s) à contour`];
  for (const p of g.groupes) out.push(`  groupe ${p.groupe} ${boite(p.boite)} : écart ${p.ecart} px (${p.proche}), ${p.membres} élément(s)${p.ecart < 0 ? ' — sur ou au-delà du contour' : ''}`);
  if (g.capture) out.push(`  capture de la géométrie (pleine page) : ${g.capture}`);
  return out;
}
