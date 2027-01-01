// L1349 : l'eau de la page neuve : une rivière par machine, le bassin, les flèches de la correction et le barrage de l'entrée, dessinés derrière le texte
// d'après les boîtes réelles (repris de l'exemple de la fiche). Aucun chiffre ici : l'eau coule où une carte est active, le barrage ferme sur un lot raté.
const tous = (racine, s) => [...racine.querySelectorAll(s)];
const DEGRADES = '<defs><linearGradient id="w"><stop offset="0" stop-color="#14306b"/><stop offset="1" stop-color="#1b4a94"/></linearGradient>'
  + '<linearGradient id="wr"><stop offset="0" stop-color="#3a1220"/><stop offset="1" stop-color="#5a1620"/></linearGradient></defs>';
const BASSIN = '#1b4a94', TRAIT = '#a9cdff', BARRAGE = '#f8c153';
/** Le fond d'une rivière ; muette : rouge sombre, bord tireté rouge. */
const fond = (muette) => `fill="url(#${muette ? 'wr' : 'w'})"${muette ? ' stroke="#ff9c94" stroke-width="1.5" stroke-dasharray="6 6"' : ''}`;

/** Le bord droit du texte d'une rangée « 1 place libre » : le canal repart après lui. */
function finDuTexte(e, origine) {
  const r = document.createRange();
  r.selectNodeContents(e);
  return r.getBoundingClientRect().right - origine + 14;
}

/** En colonnes : les rivières partent du total « À faire », traversent Code et Tests, et se jettent dans le bassin, qui sort à droite. */
function enColonnes(salle, boite, d, { ratee, active }) {
  const P = boite('.parcours'), rivs = tous(salle, '.riv'), en = boite('.zent'), re = boite('.zrel'), source = boite('#tf'), th = boite('.th.code');
  const x0 = re.l - 17, haut = boite(rivs[0]).t, fin = boite(rivs.at(-1)).b, bas = Math.max(fin, re.b, en.b), br = en.r + 14, x1 = P.l + 30;
  const ox = P.l - (d.bande ? 24 : d.fixe ? 58 : 44), oy = (source.t + source.b) / 2, y = haut + 118, gx = (br + P.r) / 2;
  let h = rivs.map((r) => {
    const q = boite(r);
    return `<path d="M${ox} ${oy - 14}C${P.l + 8} ${oy - 14} ${P.l - 26} ${q.t} ${x1} ${q.t}H${x0 + 34}V${q.b}H${x1}C${P.l - 26} ${q.b} ${P.l + 8} ${oy + 14} ${ox} ${oy + 14}Z" ${fond(r.classList.contains('muet'))}/>`;
  }).join('');
  h += `<path d="M${x0 + 22} ${haut}H${br - 42}Q${br} ${haut} ${br} ${haut + 42}V${y - 20}C${br} ${y} ${br + 18} ${y} ${P.r} ${y}V${y + 34}C${br + 18} ${y + 34} ${br} ${y + 34} ${br} ${y + 54}`
    + `V${bas - 42}Q${br} ${bas} ${br - 42} ${bas}H${x0 + 22}Q${x0} ${bas} ${x0} ${bas - 22}V${haut + 22}Q${x0} ${haut} ${x0 + 22} ${haut}Z" fill="${BASSIN}"/>`;
  h += ratee ? `<path d="M${gx} ${y - 32}V${y + 66}" stroke="${BARRAGE}" stroke-width="7" class="respire"/>`
    : `<path class="${active ? 'coule' : ''}" d="M${br - 4} ${y + 17}H${P.r}" stroke="${TRAIT}" stroke-width="2.5"/>`;
  h += `<path d="M${(th.l + th.r) / 2} ${haut}V${fin}" stroke="#f2f5f9" stroke-opacity=".5" stroke-width="1.5" stroke-dasharray="3 6"/>`;
  for (const c of tous(salle, '.riv>:is(.code,.tests):not(.vide)')) {
    const k = boite(c), coule = !!c.dataset.actif, canal = (k.t + k.b) / 2, texte = c.classList.contains('dit') && !c.classList.contains('renvoi');
    h += `<path class="${coule ? 'coule' : ''}" d="M${texte ? finDuTexte(c, salle.getBoundingClientRect().left) : th.l - 12} ${canal}H${x0}" stroke="${coule ? '#7fb0f5' : '#9db2d8'}" stroke-width="2"${coule ? '' : ' stroke-opacity=".7"'}/>`;
  }
  return { h, ferme: { x: gx - 19, y: y - 52 } };
}

/** Empilé : les rivières se suivent, reliées par un canal à gauche, puis le bassin. */
function empile(salle, boite, d, { ratee, active }) {
  const P = boite('.parcours'), rivs = tous(salle, '.riv'), en = boite('.zent'), { l, w } = boite(rivs[0]), t = boite('.th.rel').t, rayon = d.mono ? 0 : 18;
  let h = rivs.map((r, i) => {
    const q = boite(r), n = i < rivs.length - 1 ? boite(rivs[i + 1]).t : t;
    return `<rect x="${l + 20}" y="${q.b - 20}" width="24" height="${n - q.b + 40}" fill="${BASSIN}"/><rect x="${q.l}" y="${q.t}" width="${q.w}" height="${q.h}" rx="${rayon}" ${fond(r.classList.contains('muet'))}/>`
      + `<path class="${r.querySelector('[data-actif]') ? 'coule' : ''}" d="M${l + 32} ${q.b}V${n}" stroke="${TRAIT}" stroke-width="2.5"/>`;
  }).join('');
  h += `<rect x="${l}" y="${t}" width="${w}" height="${en.b - t}" rx="${rayon}" fill="${BASSIN}"/><rect x="${l + 20}" y="${en.b - 10}" width="24" height="${P.b - en.b + 10}" fill="${BASSIN}"/>`;
  h += ratee ? `<path class="respire" d="M${l + 2 + (d.mono ? 6 : 0)} ${en.b + 8}H${l + 62}" stroke="${BARRAGE}" stroke-width="7"/>`
    : `<path class="${active ? 'coule' : ''}" d="M${l + 32} ${en.b}V${P.b}" stroke="${TRAIT}" stroke-width="2.5"/>`;
  return { h, ferme: { x: l + 72, y: en.b } };
}

/** « refusé » descend vers Correction, « corrigé » remonte ; elles coulent dès que Correction n'est pas vide. */
const fleches = (salle, boite, coule) => tous(salle, '.fleches span').map((s, i) => {
  const q = boite(s), x = i ? q.r + 10 : q.l - 10, a = i ? q.b - 6 : q.t + 6, z = i ? q.t + 6 : q.b - 6, k = i ? 1 : -1;
  return `<path class="${coule ? 'coule' : ''}" d="M${x} ${a}V${z}" stroke="${TRAIT}" stroke-width="2.5"/><path d="M${x - 7} ${z + k * 9}L${x} ${z}L${x + 7} ${z + k * 9}" stroke="${TRAIT}" stroke-width="2.5" fill="none"/>`;
}).join('');

let dessinee = '';
/** Redessine l'eau derrière `salle` si une boîte a bougé ou si un état a changé ; sinon le dessin reste, et son mouvement avec. */
export function dessinerEau(salle, disposition, etat) {
  const svg = salle.querySelector('#eau'), ferme = salle.querySelector('.ferme'), origine = salle.getBoundingClientRect();
  const boite = (e) => {
    const r = (typeof e === 'string' ? salle.querySelector(e) : e).getBoundingClientRect();
    return { l: r.left - origine.left, r: r.right - origine.left, t: r.top - origine.top, b: r.bottom - origine.top, w: r.width, h: r.height };
  };
  let html = '';
  if (salle.querySelector('.riv')) {
    const { h, ferme: ou } = (disposition.large ? enColonnes : empile)(salle, boite, disposition, etat);
    html = DEGRADES + h + fleches(salle, boite, etat.correction);
    ferme.style.cssText = `left:${ou.x}px;top:${ou.y}px`;
  }
  if (html === dessinee && svg.childElementCount) return;
  dessinee = html;
  svg.innerHTML = html;
}
