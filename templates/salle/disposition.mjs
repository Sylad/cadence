// La disposition de la carte des routes de la salle des machines (L1126) : où va chaque balise, chaque appareil et chaque étiquette.
// Sans DOM : la page lui passe une fonction qui mesure un texte (canvas measureText) ; les tests lui en passent une autre.
// L1126/t1 (mouvement jugé « très bizarre » par Sylvain le 10-12) : chaque appareil a sa rangée, gardée tant qu'il est sur la carte (pas de
// permutation d'une vue à l'autre ; la plus ancienne juste au-dessus de la route) ; une route réserve ses rangées et ne rétrécit jamais tant que la page est ouverte (rien ne saute quand un
// run s'intègre, part ou arrive dans une rangée libre) ; la traînée part de la balise Lancé.
// Revue L1126/t1 : les colonnes de la chaîne de cadence run sont là dès la première vue (une étape « Revue » qui apparaît ne déplace plus les
// appareils des autres colonnes) ; l'étiquette tient sur une ligne, comme dans la maquette v2, et une route réserve 5 rangées de 26 px (la
// hauteur des 3 rangées de 38 px d'avant) : le 4e et le 5e run d'une machine entrent dans une rangée libre, rien ne pousse la page.

/**
 * Les colonnes de la carte dès la première vue : la chaîne que note cadence run (salle-etapes.ts), dans son ordre. Une étape qu'aucune ne porte
 * (QA, une étape déclarée par une source) s'y insère quand un run l'a, puis reste.
 */
export const COLONNES_CADENCE = ['Lancé', 'Maquette', 'Session', 'Porte', 'Revue', 'Intégré'];
/** Les rangées qu'une route réserve quand la config ne dit pas ses créneaux. */
export const RANGEES_DEFAUT = 5;
/** L'écart entre deux rangées : celui de la maquette v2 ; une étiquette d'une ligne et le halo d'un bloqué y tiennent. */
const HAUTEUR_RANGEE = 26;
const MARGE_ROUTE = 34;
/** Sous la route : le nom et le libellé de la machine, à gauche ; une panne de lecture, le long de la route. */
const MARGE_BAS = 20;
/** Un run intégré reste sur la balise Intégré, avec son éclair, 15 min. */
const ECLAIR_MS = 15 * 60_000;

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

/** Deux boîtes { x, y, l, h } se recouvrent-elles (bord contre bord ne compte pas). */
export const recouvre = (a, b) => a.x < b.x + b.l && b.x < a.x + a.l && a.y < b.y + b.h && b.y < a.y + a.h;

/** La clé d'un run sur la page : sa machine et son id (deux machines peuvent donner le même id à deux runs, même seconde et même pid). */
export const cleRun = (r) => `${encodeURIComponent(r.machine)}/${encodeURIComponent(r.id)}`;

/** Un run intégré depuis moins de 15 min : il reste sur la carte, à la balise Intégré, avec son éclair. */
export const eclairRecent = (r, maintenant = Date.now()) => r.statut === 'fini' && !!r.integre && !!r.fin && maintenant - Date.parse(r.fin) < ECLAIR_MS;

/** Les runs d'une machine posés sur la carte : ceux qui volent, attendent ou sont bloqués, et chaque intégré récent ; dans l'ordre de lancement. */
export const surLaCarte = (m, maintenant = Date.now()) => m.runs.filter((r) => r.statut !== 'fini' || eclairRecent(r, maintenant))
  .sort((a, b) => a.debut.localeCompare(b.debut) || a.id.localeCompare(b.id));

/**
 * Les rangées des appareils d'une route : un appareil déjà posé garde la sienne ; un nouveau prend la première libre, dans l'ordre de lancement.
 * `precedents` : Map(clé → rang) de la vue d'avant ; rend celle de cette vue (les runs partis libèrent leur rangée).
 */
export function attribuerRangs(precedents, runs) {
  const rangs = new Map(), pris = new Set();
  for (const r of runs) {
    const k = cleRun(r), avant = precedents.get(k);
    if (avant !== undefined && !pris.has(avant)) { rangs.set(k, avant); pris.add(avant); }
  }
  for (const r of runs) {
    const k = cleRun(r);
    if (rangs.has(k)) continue;
    let rang = 0;
    while (pris.has(rang)) rang++;
    rangs.set(k, rang); pris.add(rang);
  }
  return rangs;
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

/** La mémoire de la carte d'une vue à l'autre : rangées des appareils, rangées réservées par route, colonnes vues, lignes de libellés. */
export const memoireCarte = () => ({ rangs: new Map(), reserve: new Map(), colonnes: [], lignes: 1 });

/**
 * La carte entière pour une largeur : colonnes (x de chaque étape), routes (y, hauteur, balises) et appareils (x, y, étiquette). `mesurer(texte, taille)`
 * rend la largeur en px d'un texte dans la police de la page. `memoire` (memoireCarte()) est mise à jour : la page la garde d'une vue à l'autre ;
 * sans elle, chaque vue est disposée seule.
 */
export function disposerCarte(machines, largeur, mesurer, maintenant = Date.now(), memoire = memoireCarte()) {
  const etroit = largeur < 760;
  const gauche = Math.min(200, Math.max(120, ...machines.map((m) => mesurer(m.nom, 16) + 28))), droite = 40;
  // les colonnes de cadence run d'emblée ; une colonne vue reste (un run qui part ne fait pas glisser les autres) ; une étape neuve s'insère à sa place
  const noms = ordreColonnes([COLONNES_CADENCE, memoire.colonnes, ...machines.flatMap((m) => m.runs.map((r) => r.etapes.map((e) => e.nom)))]);
  memoire.colonnes = noms;
  const pas = noms.length > 1 ? (largeur - gauche - droite) / (noms.length - 1) : 0;
  const colonnes = noms.map((nom, i) => ({ nom, x: noms.length > 1 ? gauche + pas * i : (gauche + largeur - droite) / 2 }));
  const xDe = new Map(colonnes.map((c) => [c.nom, c.x]));
  const libelles = lignesLibelles(colonnes, (t) => mesurer(t, etroit ? 11 : 13));
  memoire.lignes = Math.max(memoire.lignes, libelles.n);
  const haut = 26 + memoire.lignes * 18;
  let y = haut + 18;
  const routes = [], appareils = [], rangs = new Map();
  for (const m of machines) {
    const runs = surLaCarte(m, maintenant), aRangs = attribuerRangs(memoire.rangs, runs);
    const n = Math.max(m.creneaux ?? RANGEES_DEFAUT, memoire.reserve.get(m.nom) ?? 0, ...[...aRangs.values()].map((r) => r + 1));
    memoire.reserve.set(m.nom, n);
    // la route passe sous ses rangées : la rangée 0 (le plus ancien) juste au-dessus d'elle, les suivantes au-dessus ; une étiquette, posée
    // au-dessus de son appareil, ne croise ainsi ni la route ni une traînée
    const hauteur = n * HAUTEUR_RANGEE + MARGE_ROUTE, yLigne = y + hauteur - MARGE_BAS;
    // chaque route porte toutes les colonnes : une balise ne naît pas sous un appareil d'une autre route
    routes.push({ nom: m.nom, y: yLigne, haut: y, hauteur, rangees: n, balises: colonnes.map((c) => ({ nom: c.nom, x: c.x })) });
    const xLance = xDe.get('Lancé') ?? colonnes[0].x;
    for (const r of runs) {
      const id = cleRun(r), rang = aRangs.get(id), eclair = r.statut === 'fini';
      const x = xDe.get(eclair ? 'Intégré' : r.etape) ?? colonnes[0].x;
      const largeurEtiquette = mesurer(etiquetteRun(r, eclair), 13) + mesurer(` · ${sousEtiquette(r, maintenant)}`, 12);
      rangs.set(id, rang);
      appareils.push({ id, run: r, machine: m.nom, rang, x, y: yLigne - HAUTEUR_RANGEE / 2 - rang * HAUTEUR_RANGEE, eclair, depart: Math.min(xLance, x),
        largeur: largeurEtiquette, gauche: x + ecartEtiquette(r) + largeurEtiquette > largeur - 8 });
    }
    y += hauteur;
  }
  memoire.rangs = rangs;
  return { largeur, hauteur: y + 14, gauche, haut, colonnes, libelles: { lignes: libelles.lignes, n: memoire.lignes }, routes, appareils };
}

const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);

/** Depuis quand un run est bloqué : sa fin s'il s'est arrêté, sinon son dernier signe de vie. */
export const depuisBloque = (r) => r.fin ?? r.dernier;

/** Une durée en minutes, dite à l'humain : « < 1 min » plutôt que « 0 min » (revue L1126/t1 : « 0 min » sur des runs de plusieurs minutes). */
export const duree = (m) => (m < 1 ? '< 1 min' : m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`);
export const minutesDepuis = (iso, maintenant = Date.now()) => Math.max(0, Math.floor((maintenant - Date.parse(iso)) / 60_000));

/** Les deux lignes de l'étiquette d'un appareil ; un run intégré porte l'éclair. */
export const etiquetteRun = (r, eclair = false) => `${eclair ? '⚡ ' : ''}${r.lot ? `${r.projet}:${r.lot}` : r.projet}`;
/**
 * La seconde ligne : l'étape et le temps de vol depuis le lancement (celui de l'étape est dans « À bord ») ; bloqué : depuis quand ;
 * intégré : à quelle heure.
 */
export function sousEtiquette(r, maintenant = Date.now()) {
  if (r.statut === 'bloque') return `BLOQUÉ ${duree(minutesDepuis(depuisBloque(r), maintenant))}`;
  if (r.statut === 'attend') return r.raison;
  if (r.statut === 'fini') return r.integre && r.fin ? `intégré à ${hhmm(r.fin)}` : r.raison;
  return `${r.etape.toLowerCase()} · en vol ${duree(minutesDepuis(r.debut, maintenant))}`;
}

/** L'écart entre l'appareil et son étiquette : plus grand pour un bloqué, que cerne un halo rouge. */
export const ecartEtiquette = (r) => (r.statut === 'bloque' ? 24 : 18);

/** Les boîtes des étiquettes posées (pour la vérification par mesure : aucune ne recouvre une autre). */
export function boitesEtiquettes(carte) {
  return carte.appareils.map((a) => ({ id: a.id, x: a.gauche ? a.x - ecartEtiquette(a.run) - a.largeur : a.x + ecartEtiquette(a.run),
    y: a.y - 22, l: a.largeur, h: 18 }));
}
