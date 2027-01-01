// L1349 : les dispositions de la page neuve et le partage des rangées entre les machines (docs/salle.md, « The new page »). Le partage est pur ; les
// seuils sont ceux de salle.css, lus par matchMedia pour que le script et le style changent ensemble.
const mq = (q) => matchMedia(q).matches;

/** La disposition du moment. Un texte agrandi la fait changer comme une fenêtre plus petite : les seuils sont en `em`. */
export function disposition() {
  const bande = mq('(min-width:153.75em) and (min-height:37.5em) and (max-height:56.24em)');
  return { mono: mq('(max-width:39.99em)'), large: mq('(min-width:90em)'), fixe: mq('(min-width:120em)'), bande, bandeHaute: bande && mq('(min-height:43.75em)'),
    extra: mq('(min-width:120em) and (min-height:71.9em)') && !mq('(min-width:212.5em)') };
}

/** La hauteur permise au parcours, en px ; `r` : la taille de texte du navigateur sur 16 px. */
export function hauteurPermise(d, hauteur, r) {
  if (d.bandeHaute) return hauteur - 188 * r;
  if (d.bande || !d.fixe) return hauteur - 12 * r;
  return d.extra ? hauteur - 590 * r : Math.max(900 * r, hauteur) - 370 * r;
}

const RANGEE = 46, TITRES = 76, ENTRE = 20, MINI = 2;
/**
 * Les rangées de chaque machine, d'après celles qu'elle demande (ses cartes, puis ses places libres) : 2 au moins ; tant que la somme dépasse ce que la
 * hauteur permet, la rivière qui en a le plus en perd une, à égalité la plus basse à l'écran. `deborde` : même à 2 partout, ça ne tient pas, la page défile.
 */
export function partager(voulues, d, hauteur, r) {
  const rangs = voulues.map((v) => Math.max(MINI, v));
  if (!d.large) return { rangs: rangs.map((v) => Math.min(v, d.mono ? 6 : 12)), deborde: false };
  const permises = Math.floor((hauteurPermise(d, hauteur, r) / r - TITRES - ENTRE * (rangs.length - 1)) / RANGEE);
  for (;;) {
    const plus = Math.max(MINI, ...rangs);
    if (rangs.reduce((a, b) => a + b, 0) <= permises) return { rangs, deborde: false };
    if (plus === MINI) return { rangs, deborde: true };
    rangs[rangs.lastIndexOf(plus)]--;
  }
}

/**
 * Ce qui se voit d'une rivière de `max` rangées : ses premières cartes, celles que « + n autres » compte, et la mention de ses places libres s'il reste
 * une rangée (`rangs` : les rangées remplies). La mention dit toutes les places libres, même quand la hauteur n'en laisse pas une rangée à chacune.
 */
export function couper(cartes, libres, max) {
  if (cartes.length > max) return { vues: cartes.slice(0, max - 1), cachees: cartes.slice(max - 1), libres: 0, rangs: max };
  const reste = Math.min(libres, max - cartes.length);
  return { vues: cartes, cachees: [], libres: reste ? libres : 0, rangs: cartes.length + reste };
}
