// La disposition de la carte des routes de la salle des machines (L1126) : où va chaque balise, chaque appareil et chaque étiquette.
// Sans DOM : la page lui passe une fonction qui mesure un texte (canvas measureText) ; les tests lui en passent une autre. Deux étiquettes
// ne se recouvrent jamais : les appareils d'une même route se rangent en rangées, une rangée n'accueille une étiquette que si sa place est libre.

/** Les étapes de base d'une route sans run : celles de tout run de cadence run. */
export const ETAPES_BASE = ['Lancé', 'Session', 'Porte', 'Intégré'];

/**
 * L'ordre des colonnes : chaque chaîne de run garde son ordre, une étape neuve se place juste après celle qui la précède dans sa chaîne
 * (au début si elle ouvre la chaîne). Une étape que ne porte aucun run n'a pas de colonne, sauf les étapes de base d'une route vide.
 */
export function ordreColonnes(chaines) {
  const ordre = [];
  for (const chaine of chaines) {
    let apres = -1;
    for (const nom of chaine) {
      const i = ordre.indexOf(nom);
      if (i >= 0) { apres = Math.max(apres, i); continue; }
      ordre.splice(apres + 1, 0, nom);
      apres += 1;
    }
  }
  return ordre;
}

/** Les balises d'une machine : les étapes de ses runs, ou celles de base quand elle n'en a pas. */
export const balisesDe = (machine) => {
  const noms = new Set(machine.runs.flatMap((r) => r.etapes.map((e) => e.nom)));
  return noms.size ? [...noms] : ETAPES_BASE;
};

/** Deux boîtes { x, y, l, h } se recouvrent-elles (bord contre bord ne compte pas). */
export const recouvre = (a, b) => a.x < b.x + b.l && b.x < a.x + a.l && a.y < b.y + b.h && b.y < a.y + a.h;

/** Les rangées d'une route : 0, puis une au-dessous, une au-dessus, deux au-dessous… */
const decalage = (rang) => (rang === 0 ? 0 : (rang % 2 ? 1 : -1) * Math.ceil(rang / 2));

/**
 * Range les étiquettes d'une route : chaque élément { id, x, largeur } (x : l'appareil ; largeur : celle de son étiquette) reçoit une rangée et un
 * côté (droite, ou gauche près du bord droit). Une rangée garde l'intervalle horizontal qu'occupent ses étiquettes ; l'élément prend la première
 * rangée libre sur le sien. Rend { places: Map(id → { rang, gauche, x0, x1 }), rangees }.
 */
export function rangerRoute(elements, o) {
  const { bordDroit, ecart = 18, marge = 8 } = o;
  const occupees = []; // par rang : liste d'intervalles [x0, x1]
  const places = new Map();
  for (const el of [...elements].sort((a, b) => a.x - b.x || String(a.id).localeCompare(String(b.id)))) {
    const gauche = el.x + ecart + el.largeur > bordDroit;
    const x0 = gauche ? el.x - ecart - el.largeur - marge : el.x - 14 - marge;
    const x1 = gauche ? el.x + 14 + marge : el.x + ecart + el.largeur + marge;
    let rang = 0;
    while ((occupees[rang] ?? []).some(([a, b]) => x0 < b && a < x1)) rang++;
    (occupees[rang] ??= []).push([x0, x1]);
    places.set(el.id, { rang, gauche, x0, x1 });
  }
  return { places, rangees: Math.max(1, occupees.length) };
}

/**
 * Les libellés des colonnes sur une ou deux lignes : un libellé qui toucherait son voisin de gauche descend d'une ligne. Rend la ligne de chacun
 * (0 ou 1) et le nombre de lignes.
 */
export function lignesLibelles(colonnes, mesurer, ecart = 10) {
  const lignes = [], fins = [-Infinity, -Infinity];
  for (const c of colonnes) {
    const l = mesurer(c.nom), x0 = c.x - l / 2, x1 = c.x + l / 2;
    const ligne = x0 >= fins[0] + ecart ? 0 : 1;
    fins[ligne] = Math.max(fins[ligne], x1);
    lignes.push(ligne);
  }
  return { lignes, n: lignes.includes(1) ? 2 : 1 };
}

const HAUTEUR_RANGEE = 38;
const MARGE_ROUTE = 30;

/**
 * La carte entière pour une largeur : colonnes (x de chaque étape), routes (y, hauteur, balises) et appareils (x, y, étiquette). `mesurer(texte, taille)`
 * rend la largeur en px d'un texte dans la police de la page.
 */
export function disposerCarte(machines, largeur, mesurer, maintenant = Date.now()) {
  const etroit = largeur < 760;
  const gauche = Math.min(200, Math.max(120, ...machines.map((m) => mesurer(m.nom, 16) + 28))), droite = 40;
  const noms = ordreColonnes([...machines.flatMap((m) => m.runs.map((r) => r.etapes.map((e) => e.nom))), ...machines.map(balisesDe)]);
  const pas = noms.length > 1 ? (largeur - gauche - droite) / (noms.length - 1) : 0;
  const colonnes = noms.map((nom, i) => ({ nom, x: noms.length > 1 ? gauche + pas * i : (gauche + largeur - droite) / 2 }));
  const xDe = new Map(colonnes.map((c) => [c.nom, c.x]));
  const libelles = lignesLibelles(colonnes, (t) => mesurer(t, etroit ? 11 : 13));
  let y = 26 + libelles.n * 18 + 18;
  const routes = [], appareils = [], eclairs = [];
  for (const m of machines) {
    const enVol = m.runs.filter((r) => r.statut !== 'fini'), eclair = dernierEclair(m, maintenant);
    const elements = enVol.map((r) => ({ id: r.id, x: xDe.get(r.etape) ?? colonnes[0].x, largeur: Math.max(mesurer(etiquetteRun(r), 13), mesurer(sousEtiquette(r, maintenant), 12)) }));
    if (eclair) elements.push({ id: `eclair:${eclair.id}`, x: xDe.get('Intégré') ?? colonnes.at(-1).x, largeur: mesurer(texteEclair(eclair), 12) });
    const { places, rangees } = rangerRoute(elements, { bordDroit: largeur - 8 });
    const hauts = Math.floor((rangees - 1) / 2), plein = rangees * HAUTEUR_RANGEE + MARGE_ROUTE, hauteur = Math.max(96, plein);
    const yRoute = y + MARGE_ROUTE / 2 + (hauteur - plein) / 2 + hauts * HAUTEUR_RANGEE + HAUTEUR_RANGEE / 2;
    routes.push({ nom: m.nom, y: yRoute, haut: y, hauteur, balises: balisesDe(m).map((n) => ({ nom: n, x: xDe.get(n) })).sort((a, b) => a.x - b.x) });
    for (const el of elements) {
      const p = places.get(el.id), yEl = yRoute + decalage(p.rang) * HAUTEUR_RANGEE;
      if (eclair && el.id === `eclair:${eclair.id}`) { eclairs.push({ id: eclair.id, run: eclair, x: el.x, y: yRoute, yEtiquette: yEl, gauche: p.gauche, largeur: el.largeur }); continue; }
      const r = enVol.find((x) => x.id === el.id);
      appareils.push({ id: el.id, run: r, machine: m.nom, x: el.x, y: yEl, gauche: p.gauche, largeur: el.largeur, depart: xDe.get(r.etapes[0]?.nom) ?? el.x });
    }
    y += hauteur;
  }
  return { largeur, hauteur: y + 10, gauche, colonnes, libelles, routes, appareils, eclairs };
}

/** L'éclair d'une route : son dernier run intégré depuis moins de 15 min. */
const ECLAIR_MS = 15 * 60_000;
export function dernierEclair(machine, maintenant = Date.now()) {
  return machine.runs.filter((r) => r.statut === 'fini' && r.integre && r.fin && maintenant - Date.parse(r.fin) < ECLAIR_MS)
    .sort((a, b) => b.fin.localeCompare(a.fin))[0];
}
const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
export const texteEclair = (r) => `⚡ ${etiquetteRun(r)} · ${hhmm(r.fin)}`;

/** Depuis quand un run est bloqué : sa fin s'il s'est arrêté, sinon son dernier signe de vie. */
export const depuisBloque = (r) => r.fin ?? r.dernier;

/** Les deux lignes de l'étiquette d'un appareil. */
export const etiquetteRun = (r) => (r.lot ? `${r.projet}:${r.lot}` : r.projet);
export function sousEtiquette(r, maintenant = Date.now()) {
  const min = (iso) => Math.max(0, Math.floor((maintenant - Date.parse(iso)) / 60_000));
  const duree = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`);
  if (r.statut === 'bloque') return `BLOQUÉ ${duree(min(depuisBloque(r)))}`;
  if (r.statut === 'attend') return r.raison;
  if (r.statut === 'fini') return r.raison;
  const debut = r.etapes.find((e) => e.nom === r.etape)?.debut ?? r.debut;
  return `${r.etape.toLowerCase()} · ${duree(min(debut))}`;
}

/** Les boîtes des étiquettes posées (pour la vérification par mesure : aucune ne recouvre une autre). */
export function boitesEtiquettes(carte) {
  const boite = (id, x, y, gauche, l) => ({ id, x: gauche ? x - 18 - l : x + 18, y: y - 20, l, h: 34 });
  return [...carte.appareils.map((a) => boite(a.id, a.x, a.y, a.gauche, a.largeur)), ...carte.eclairs.map((e) => boite(`eclair:${e.id}`, e.x, e.yEtiquette, e.gauche, e.largeur))];
}
