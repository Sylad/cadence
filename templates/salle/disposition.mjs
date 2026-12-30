// La disposition de la carte des routes de la salle des machines (L1126) : où va chaque balise, chaque appareil et chaque étiquette.
// Sans DOM : la page lui passe une fonction qui mesure un texte (canvas measureText) ; les tests lui en passent une autre.
// L1126/t1 (mouvement jugé « très bizarre » par Sylvain le 10-12) : chaque appareil a sa rangée, gardée tant qu'il est sur la carte (pas de
// permutation d'une vue à l'autre ; la plus ancienne juste au-dessus de la route) ; une route réserve ses rangées et ne rétrécit jamais tant que la page est ouverte (rien ne saute quand un
// run s'intègre, part ou arrive dans une rangée libre) ; la traînée part de la balise Lancé.
// Revue L1126/t1 : les colonnes de la chaîne de cadence run sont là dès la première vue (une étape « Revue » qui apparaît ne déplace plus les
// appareils des autres colonnes) ; l'étiquette tient sur une ligne, comme dans la maquette v2, et une route réserve 5 rangées de 26 px (la
// hauteur des 3 rangées de 38 px d'avant) : le 4e et le 5e run d'une machine entrent dans une rangée libre, rien ne pousse la page.
// Passe 4 (revue du 10-12 21 h 42) : une étiquette ne passe ni sous un appareil voisin ni sous son halo — elle commence après celui qui couvre
// son départ et s'arrête, coupée (…), avant le suivant (poserEtiquette) ; les runs d'une machine figée ou injoignable disent « lue à HH:MM ».

/**
 * Les colonnes de la carte dès la première vue : la chaîne que note cadence run (salle-etapes.ts), dans son ordre. Une étape qu'aucune ne porte
 * (QA, une étape déclarée par une source) s'y insère quand un run l'a, puis reste.
 */
export const COLONNES_CADENCE = ['Lecture', 'Code', 'Tests', 'Porte', 'Intégré'];
/**
 * Passe « maquette + spec » (10-12) : les colonnes sont celles de la maquette, dans son ordre. « Revue » n'est là que si une source de moteur est
 * déclarée ou qu'un run a une revue ; « En prod » que si une livraison est connue (spec, tableau des états) : absentes, pas vides.
 */
export const COLONNES = ['Lecture', 'Code', 'Tests', 'Porte', 'Revue', 'Intégré', 'En prod'];
/** La colonne d'une étape de run : le lancement et la maquette à valider précèdent le code ; la session code ; une QA ou une livraison est en prod. */
const COLONNE_DE = { Lancé: 'Lecture', Maquette: 'Lecture', Lecture: 'Lecture', Session: 'Code', Code: 'Code', Tests: 'Tests', Porte: 'Porte', Revue: 'Revue',
  Intégré: 'Intégré', QA: 'En prod', 'En prod': 'En prod' };
/** La colonne d'une étape, ou rien pour une étape qui n'en a pas (déclarée par une source : elle se lit dans « À bord »). */
export const colonneDe = (nom) => COLONNE_DE[nom];
/** Les colonnes à montrer : la base, plus « Revue » et « En prod » quand la vue les prouve (`o.revue`, `o.prod`) ou qu'un run y est passé ; une colonne vue reste. */
export function colonnesDe(machines, o = {}, vues = []) {
  const passees = new Set(machines.flatMap((m) => m.runs.flatMap((r) => r.etapes.map((e) => colonneDe(e.nom)))));
  const facultatives = { Revue: o.revue, 'En prod': o.prod };
  return COLONNES.filter((n) => !(n in facultatives) || facultatives[n] || passees.has(n) || vues.includes(n));
}
/** Une question (pas un quota) : le run attend quelqu'un et n'occupe pas de place du moteur (« hors place »). */
export const estQuestion = (r) => r.statut === 'attend' && !/^quota/.test(r.raison);
/**
 * Un run qui ne bouge plus depuis plus de 24 h n'est plus dans le ciel : il est compté sous le ciel (« N runs abandonnés »). Bloqué, ou en attente
 * de quota (revue de L1126/t3, mineur 6 : la décision de garder au bandeau ne parlait que des questions) ; une question ne l'est
 * qu'après 14 jours (L1297, questionPerimee).
 * Un run en vol ne l'est jamais. `lueA` (L1126/t8) : le run reste de la dernière lecture d'une machine qu'on ne lit plus — aucun état n'est
 * déduit de son âge, il reste dessiné en contour, « lue à HH:MM ».
 */
const ABANDON_MS = 24 * 3600_000;
export const abandonne = (r, maintenant = Date.now(), lueA = undefined) => !lueA && (r.statut === 'bloque' || (r.statut === 'attend' && !estQuestion(r)))
  && maintenant - Date.parse(r.fin ?? r.dernier) > ABANDON_MS;
/** Une question posée il y a plus de 2 h (spec v3, R5) : elle sort du ciel et reste sous l'icône neutre des questions de l'en-tête (L1189), tant qu'on n'y a pas répondu. */
const QUESTION_ANCIENNE_MS = 2 * 3600_000;
export const questionAncienne = (r, maintenant = Date.now()) => estQuestion(r) && maintenant - Date.parse(r.dernier) > QUESTION_ANCIENNE_MS;
/**
 * Un run arrêté (bloqué ou en attente) dont le lot a été relancé depuis, sur quelque machine que ce soit : remplacé, il n'est plus dans le ciel
 * (revue du 10-12 23 h 45 : trois runs arrêtés d'un lot relancé restaient dans le ciel et comptaient « en vol »). Rend le run qui l'a remplacé.
 * Un run en vol ne l'est jamais : deux runs en vol d'un même lot sont deux avions (L1126/t8 : rien n'est deviné, pas même pour le run resté de
 * la dernière lecture d'une machine qu'on ne lit plus).
 */
export const remplacant = (r, tous = []) => (r.statut === 'bloque' || r.statut === 'attend') && r.lot
  ? tous.filter((x) => x !== r && x.projet === r.projet && x.lot === r.lot && x.debut > r.debut).sort((a, b) => b.debut.localeCompare(a.debut))[0] : undefined;
/**
 * L1297 : l'heure du run qui a relancé le lot de `r` : celui de la vue, ou celui que son état seul connaît (`relance`, salle-local.ts : fini depuis plus de 24 h, ou clos).
 */
export const relanceLe = (r, tous = []) => remplacant(r, tous)?.debut ?? (r.statut === 'bloque' || r.statut === 'attend' ? r.relance : undefined);
/** L1297 : l'heure où un run s'est mis à attendre, que son état note ; à défaut (version plus ancienne) son dernier signe de vie. */
export const poseeLe = (r) => r.posee ?? r.dernier;
/** L1297 : une question sans réponse depuis plus de 14 jours n'attend plus personne (vécu le 30-12 : des questions du 4 au 8-12, 22 jours et plus, comptées
 * « ? 6 » ; le 16-12, les mêmes, 12 jours au plus, étaient encore de vraies questions : L1189). Revue de L1297 : son âge se compte de l'heure où
 * elle a été posée, que l'état note — il ne dépend pas de la lecture de sa machine : figée ou injoignable, une question périmée le reste et
 * celle qui passe 14 jours le devient (la question d'une machine éteinte revenait au compteur). */
const QUESTION_PERIMEE_MS = 14 * 24 * 3600_000;
export const questionPerimee = (r, maintenant = Date.now()) => estQuestion(r) && maintenant - Date.parse(poseeLe(r)) > QUESTION_PERIMEE_MS;
/**
 * L1232 : la décision du lead sur le lot d'un run arrêté bloqué (le serveur la lit au plan : salle-tranche.ts) — « mis de côté jusqu'au 30-12 »,
 * « revu le 17-12 à 17:23 (non conforme) », « lot clos le 18-12 » ; rien pour un autre run. Il ne dit plus « bloqué depuis N h ».
 */
export const tranche = (r) => ((r.statut === 'bloque' || estQuestion(r)) && typeof r.tranche === 'string' && r.tranche ? r.tranche : undefined);
/**
 * Hors du ciel (L1232 : ou tranché par le lead), dans la ligne repliée sous lui : abandonné (plus de 24 h sans bouger), remplacé par un run plus récent du même lot, ou arrêté
 * (son processus ne tourne plus : « un run arrêté n'est ni en vol ni dans le ciel », revue du 10-12 23 h 45, point 9). Un run bloqué dont le
 * processus attend le lead (porte rouge, conflit, intégration refusée…) reste rouge dans le ciel.
 */
export const horsDuCiel = (r, maintenant = Date.now(), tous = [], lueA = undefined) => !!r.arrete || !!tranche(r) || abandonne(r, maintenant, lueA)
  || questionPerimee(r, maintenant) || !!relanceLe(r, tous);
export const abandonnes = (machines, maintenant = Date.now()) => { const tous = machines.flatMap((m) => m.runs);
  return machines.flatMap((m) => m.runs.filter((r) => horsDuCiel(r, maintenant, tous, lueA(m, r)))); };
/**
 * Le glissement d'un appareil dans sa colonne, de 0 (sur sa balise) à 0,8 au plus (jamais sur la suivante : il n'y saute que quand l'étape
 * change) : il suit le temps passé dans l'étape (la moitié du chemin en 14 min). Un run qui ne vole plus, ou qu'on ne voit plus (`fige`), reste
 * où son dernier signe de vie l'a laissé.
 */
export function glisse(r, maintenant = Date.now(), fige = false) {
  const debut = Date.parse(r.etapes.find((e) => e.nom === r.etape)?.debut ?? r.debut);
  const fin = r.statut === 'vol' && !fige ? maintenant : Math.min(maintenant, Date.parse(r.dernier));
  return 0.8 * (1 - Math.exp(-Math.max(0, fin - debut) / 60_000 / 20));
}
/**
 * La couleur d'un appareil, celle de la maquette (`p>=5 ? rose : p>=3 ? ambre : vert`, p = la colonne dans l'ordre de la maquette) : vert de
 * Lecture à Tests, ambre à Porte et Revue, rose à Intégré et En prod. Rouge seulement pour un run bloqué ; ambre pour une question posée ; gris
 * quand sa machine n'est plus lue (`grise`).
 */
export function couleurAppareil(r, colonne, grise = false) {
  if (r.statut === 'bloque') return grise || tranche(r) ? '--dim' : '--red';
  if (grise && r.statut !== 'fini') return '--dim';
  if (r.statut === 'attend') return '--amber';
  const p = Math.max(0, COLONNES.indexOf(colonne));
  return p >= 5 ? '--mag' : p >= 3 ? '--amber' : '--green';
}
/** Les rangées qu'une route réserve quand la config ne dit pas ses créneaux. */
export const RANGEES_DEFAUT = 5;
/** L'écart entre deux rangées : celui de la maquette v2 ; une étiquette d'une ligne et le halo d'un bloqué y tiennent. */
const HAUTEUR_RANGEE = 26;
/**
 * Le ciel de la maquette (revue du 10-12 23 h 45 : 570 px contre 470 à 1440 px) : les libellés des colonnes à 34 px du haut, les routes sous
 * eux à 58 px, une route de 128 px pour 5 rangées (la hauteur d'une voie de la maquette : (470 − 58 − 28) / 3), 28 px sous la dernière.
 */
const Y_LIBELLE = 34, HAUT_CIEL = 58, BAS_CIEL = 28, MARGE_VOIE = 12;
/**
 * Une route de `n` rangées : ses rangées de part et d'autre de la ligne, un peu d'air, et au moins la place de la marge de gauche (le nom au-dessus
 * de la ligne, la description ou l'état de la machine, sur deux lignes au plus, au-dessous) : vu sur la vraie salle le 11-12, deux machines injoignables
 * à 1 et 2 créneaux avaient leurs routes à 24 px et leurs noms l'un sur l'autre. À 5 rangées, 64 + 64 = 128 px, la voie de la maquette.
 */
const MARGE_DESSUS = 26, MARGE_DESSOUS = 36;
const dessusVoie = (n) => Math.max(MARGE_DESSUS, MARGE_VOIE + Math.ceil((n - 1) / 2) * HAUTEUR_RANGEE);
const dessousVoie = (n) => Math.max(MARGE_DESSOUS, MARGE_VOIE + Math.floor((n - 1) / 2) * HAUTEUR_RANGEE);
const hauteurVoie = (n) => dessusVoie(n) + dessousVoie(n);
/**
 * La place d'une rangée par rapport à la ligne de sa machine (revue du 10-12 23 h 45 : les avions sont posés sur leur ligne, comme la maquette, pas
 * au-dessus) : la rangée 0 sur la ligne, puis une au-dessus, une au-dessous, et ainsi de suite ; une rangée ne change pas quand un autre run arrive.
 */
export const decalageRangee = (rang) => (rang === 0 ? 0 : (rang % 2 ? -1 : 1) * Math.ceil(rang / 2) * HAUTEUR_RANGEE);
/** Un run intégré file vers Intégré, son éclair part, et il quitte le ciel 2 min après (spec v3, R4 : trois intégrés empilés, illisibles). */
const ECLAIR_MS = 2 * 60_000;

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

/** Un run intégré depuis moins de 2 min : il reste sur la carte, à la balise Intégré, avec son éclair. */
export const eclairRecent = (r, maintenant = Date.now()) => r.statut === 'fini' && !!r.integre && !!r.fin && maintenant - Date.parse(r.fin) < ECLAIR_MS;

/**
 * Les runs d'une machine posés sur la carte : ceux qui volent, attendent (une question de moins de 2 h) ou sont bloqués, et chaque intégré récent ;
 * dans l'ordre de lancement.
 */
export const surLaCarte = (m, maintenant = Date.now(), tous = m.runs) => m.runs.filter((r) => (r.statut !== 'fini' || eclairRecent(r, maintenant))
  && !questionAncienne(r, maintenant) && !horsDuCiel(r, maintenant, tous, lueA(m, r)))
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
export function disposerCarte(machines, largeur, mesurer, maintenant = Date.now(), memoire = memoireCarte(), o = {}) {
  const etroit = largeur < 760;
  // la marge de la maquette (190 px) : le nom, la description sur deux lignes, « non lue depuis 09:00 » tiennent sans être coupés
  const gauche = Math.min(200, Math.max(etroit ? 120 : 190, ...machines.map((m) => mesurer(m.nom, 16) + 28))), droite = 40;
  // les colonnes de cadence run d'emblée ; une colonne vue reste (un run qui part ne fait pas glisser les autres) ; une étape neuve s'insère à sa place
  const noms = colonnesDe(machines, o, memoire.colonnes);
  memoire.colonnes = noms;
  const pas = noms.length > 1 ? (largeur - gauche - droite) / (noms.length - 1) : 0;
  const colonnes = noms.map((nom, i) => ({ nom, x: noms.length > 1 ? gauche + pas * i : (gauche + largeur - droite) / 2 }));
  const xDe = new Map(colonnes.map((c) => [c.nom, c.x]));
  const libelles = lignesLibelles(colonnes, (t) => mesurer(t, etroit ? 11 : 13));
  memoire.lignes = Math.max(memoire.lignes, libelles.n);
  const plus = (memoire.lignes - 1) * 18, haut = HAUT_CIEL - 14 + plus;
  let y = HAUT_CIEL + plus;
  const routes = [], appareils = [], rangs = new Map(), tous = machines.flatMap((m) => m.runs);
  const voies = machines.map((m) => {
    const runs = surLaCarte(m, maintenant, tous), aRangs = attribuerRangs(memoire.rangs, runs);
    const n = Math.max(m.creneaux ?? RANGEES_DEFAUT, memoire.reserve.get(m.nom) ?? 0, ...[...aRangs.values()].map((r) => r + 1));
    memoire.reserve.set(m.nom, n);
    return { m, runs, aRangs, n };
  });
  // toutes les voies ont la même hauteur, comme la maquette v3 (une voie de 128 px par machine à 1440 px, quels que soient ses créneaux) :
  // celle de la plus grande, 5 rangées au moins ; une machine à 1 créneau n'a plus une voie écrasée sous les autres
  const nVoie = Math.max(RANGEES_DEFAUT, ...voies.map((v) => v.n));
  for (const { m, runs, aRangs, n } of voies) {
    // la ligne au milieu de sa voie, ses rangées de part et d'autre (decalageRangee) : la rangée 0, le plus ancien, est sur la ligne
    const hauteur = hauteurVoie(nVoie), yLigne = y + dessusVoie(nVoie);
    // chaque route porte toutes les colonnes : une balise ne naît pas sous un appareil d'une autre route
    routes.push({ nom: m.nom, y: yLigne, haut: y, hauteur, rangees: n, balises: colonnes.map((c) => ({ nom: c.nom, x: c.x })) });
    const xLance = colonnes[0].x;
    for (const r of runs) {
      const id = cleRun(r), rang = aRangs.get(id), eclair = r.statut === 'fini';
      // intégré : sur sa balise (« En prod » une fois livré) ; sinon dans la colonne de son étape, glissé du temps qu'il y a passé
      const nom = eclair ? (r.etapes.some((e) => colonneDe(e.nom) === 'En prod' && e.etat === 'fait') && xDe.has('En prod') ? 'En prod' : 'Intégré') : (colonneDe(r.etape) ?? 'Code');
      const i = Math.max(0, noms.indexOf(nom)), x0 = colonnes[i].x, x1 = colonnes[i + 1]?.x ?? x0;
      // resté de la dernière lecture d'une machine qu'on ne lit plus (L1126/t8) : il ne glisse plus, il est là où cette lecture l'a laissé
      const vuA = lueA(m, r), x = eclair ? x0 : x0 + (x1 - x0) * glisse(r, maintenant, !!vuA);
      rangs.set(id, rang);
      appareils.push({ id, run: r, machine: m.nom, rang, x, y: yLigne + decalageRangee(rang), eclair, depart: Math.min(xLance, x),
        vuA, colonne: nom, balise: x0, bord: bordGauche(rang, gauche) });
    }
    y += hauteur;
  }
  memoire.rangs = rangs;
  for (const a of appareils) Object.assign(a, poserEtiquette(a, appareils, largeur, mesurer, maintenant));
  // L1297 : un nom coupé alors que la place existe plus loin y est posé entier
  for (const a of appareils) Object.assign(a, nomEntier(a, appareils, largeur, mesurer, maintenant));
  return { largeur, hauteur: y + BAS_CIEL, gauche, haut, yLibelle: Y_LIBELLE, colonnes, libelles: { lignes: libelles.lignes, n: memoire.lignes }, routes, appareils };
}

const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);

/** Depuis quand un run est bloqué : sa fin s'il s'est arrêté, sinon son dernier signe de vie. */
export const depuisBloque = (r) => r.fin ?? r.dernier;

/** Une durée en minutes, dite à l'humain : « < 1 min » plutôt que « 0 min » (revue L1126/t1 : « 0 min » sur des runs de plusieurs minutes). */
export const duree = (m) => (m < 1 ? '< 1 min' : m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`);
export const minutesDepuis = (iso, maintenant = Date.now()) => Math.max(0, Math.floor((maintenant - Date.parse(iso)) / 60_000));

/**
 * Depuis quand les runs d'une machine ne sont plus actuels : l'heure de son dernier instantané quand il est figé (`figeDepuis`, posé par le
 * serveur) ou quand elle est injoignable ; rien pour une machine lue.
 */
export const perimeDepuis = (m) => m.figeDepuis ?? (m.erreur ? m.lu : undefined);
/**
 * L'heure de la lecture dont vient un run d'une machine qu'on ne lit plus à jour (L1126/t8, décision de Sylvain du 11-12) ; rien pour un run
 * d'une machine lue, ni pour un run fini (ce qui est fini l'est resté). Un tel run est dessiné en contour, « lue à HH:MM » : il est ce que sa
 * machine a dit à cette heure-là, rien n'est déduit de son âge ni d'un journal.
 */
export const lueA = (m, r) => (m && r.statut !== 'fini' ? perimeDepuis(m) : undefined);
/** Le jour d'une heure par rapport à celui de `maintenant` : rien pour aujourd'hui, « hier », sinon « le 09/12 ». */
export function jourDe(iso, maintenant) {
  const d = new Date(iso), jour = new Date(maintenant), hier = new Date(maintenant);
  hier.setDate(jour.getDate() - 1);
  if (d.toDateString() === jour.toDateString()) return '';
  if (d.toDateString() === hier.toDateString()) return 'hier';
  return `le ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}
/** « lue à 09:12 », « lue hier à 09:12 », « lue le 09/12 à 09:12 » : l'heure d'une lecture, dite par rapport au jour de `maintenant`. */
export function texteLueA(iso, maintenant = Date.now()) { const j = jourDe(iso, maintenant); return `lue ${j ? `${j} ` : ''}à ${hhmm(iso)}`; }
/**
 * « depuis 09:12 », « depuis hier à 09:12 », « depuis le 09/12 à 09:12 » : depuis quand une machine n'est plus lue, avec les mêmes mots que
 * « lue … » de ses avions (L1126/t9, revue de t8, mineur 4 : trois jours après, le bandeau disait « non lue depuis 08:05 » sans le jour).
 */
export function quandLe(iso, maintenant = Date.now()) { const j = jourDe(iso, maintenant); return `${j ? `${j} à ` : ''}${hhmm(iso)}`; }
export const depuisLe = (iso, maintenant = Date.now()) => `depuis ${quandLe(iso, maintenant)}`;

/** Le début de l'étiquette d'un appareil ; un run intégré porte l'éclair. */
export const etiquetteRun = (r, eclair = false) => `${eclair ? '⚡ ' : ''}${r.lot ? `${r.projet}:${r.lot}` : r.projet}`;
/**
 * La suite : l'étape et le temps de vol depuis le lancement (celui de l'étape est dans « À bord ») ; bloqué : depuis quand ;
 * intégré : à quelle heure. `vuA` (lueA : l'heure de la dernière lecture de sa machine, figée ou injoignable) : le run dit l'état lu alors, sans
 * durée qui court (« bloqué », jamais « bloqué depuis N min »), puis « lue à HH:MM ».
 */
export function sousEtiquette(r, maintenant = Date.now(), vuA = undefined) {
  if (vuA && r.statut !== 'fini') return [r.statut === 'bloque' ? 'bloqué' : r.statut === 'attend' ? r.raison : '', texteLueA(vuA, maintenant)].filter(Boolean).join(' · ');
  if (tranche(r)) return tranche(r); // L1232 : tranché par le lead, jamais « bloqué depuis N h »
  if (r.statut === 'bloque') return `bloqué depuis ${duree(minutesDepuis(depuisBloque(r), maintenant))}`;
  if (r.statut === 'attend') return estQuestion(r) ? `${r.raison} · hors place` : r.raison;
  if (r.statut === 'fini') return r.integre && r.fin ? `intégré à ${hhmm(r.fin)}` : r.raison;
  return r.raison ?? ''; // en vol : son nom seul, comme la maquette ; une porte longue dit depuis quand elle tourne (L1208)
}

/** Ce qui entoure un appareil sur la carte (salle.js le dessine) : son halo, le disque d'un bloqué, les anneaux d'un intégré. */
export const rayonAppareil = (r) => (r.statut === 'bloque' ? 20 : r.statut === 'fini' ? 30 : 13);
/** L'écart entre l'appareil et son étiquette : au-delà de ce qui l'entoure. */
export const ecartEtiquette = (r) => (r.statut === 'bloque' ? 24 : r.statut === 'fini' ? 36 : 18);
/** Le vide gardé entre une étiquette et ce qui entoure un appareil voisin ; la boîte d'une étiquette, au-dessus de son appareil. */
const JEU = 6, HAUT_ETIQUETTE = 22, BAS_ETIQUETTE = 4, MARGE_BANDE = 3;

/** Un texte coupé (…) pour tenir dans `max` px ; vide quand même « … » n'y tient pas. */
export function couper(t, max, mesure) {
  if (mesure(t) <= max) return t;
  let s = t;
  while (s.length > 0 && mesure(`${s}…`) > max) s = s.slice(0, -1);
  return s || mesure('…') <= max ? `${s}…` : '';
}

/** L'étiquette dans `max` px : entière, sinon sa suite coupée, sinon son titre coupé seul (la suite n'est jamais montrée sans le titre). */
function couperEtiquette(titre, suite, max, mesurer) {
  const l1 = mesurer(titre, 13), mono = (t) => mesurer(t, 12, true);
  if (l1 + mono(suite) <= max) return { titre, suite, largeur: l1 + mono(suite), coupee: false };
  if (l1 + mono('…') <= max) { const s = couper(suite, max - l1, mono).replace(/[ ·]+…$/, '…'); return { titre, suite: s, largeur: l1 + mono(s), coupee: true }; }
  const t = couper(titre, max, (x) => mesurer(x, 13));
  return { titre: t, suite: '', largeur: t ? mesurer(t, 13) : 0, coupee: true };
}

/**
 * La place libre d'une étiquette, comptée dans son sens (vers la droite, ou vers la gauche quand `sens` vaut -1) : de `u0` à `u1`. Chaque
 * `obstacle` [début, fin] est un appareil voisin avec ce qui l'entoure : celui qui couvre le départ le repousse, le suivant l'arrête.
 */
function placeLibre(u0, u1, obstacles) {
  let debut = u0, fin = u1;
  for (const [o0, o1] of obstacles.sort((p, q) => p[0] - q[0])) {
    if (o1 <= debut) continue;
    if (o0 > debut) { fin = Math.min(fin, o0); break; }
    debut = o1;
  }
  return [debut, Math.max(debut, fin)];
}

/**
 * L'étiquette d'un appareil, sur une ligne au-dessus de lui : à droite, ou à gauche quand elle sortirait de la carte ; jamais hors de la carte. Elle ne passe sous aucun
 * autre appareil ni sous son halo (revue L1126/t1, mineur 5) : coupée (…) si la place manque, le texte entier restant dit au survol (`complet`).
 */
function poserEtiquette(a, appareils, largeur, mesurer, maintenant) {
  const r = a.run, titre = etiquetteRun(r, a.eclair), sous = sousEtiquette(r, maintenant, a.vuA), suite = sous ? ` · ${sous}` : '';
  const entiere = mesurer(titre, 13) + mesurer(suite, 12, true), ecart = ecartEtiquette(r);
  // à droite si elle y tient entière ; sinon à gauche si elle y tient, ou s'il y a là plus de place (elle sera coupée)
  const aDroite = largeur - 8 - a.x - ecart, aGauche = a.x - ecart - a.bord;
  const gauche = entiere > aDroite && (entiere <= aGauche || aGauche > aDroite), sens = gauche ? -1 : 1;
  const [u0, u1] = placeLibre(sens * a.x + ecart, gauche ? -a.bord : largeur - 8, voisins(a, appareils, sens));
  return etiquetteDans(u0, u1, gauche, titre, suite, mesurer);
}

/** L1297 : jusqu'où une étiquette va à gauche : la ligne d'une machine et les deux rangées dessous ont son nom et sa description dans la marge. */
const bordGauche = (rang, gauche) => { const d = decalageRangee(rang); return d >= 0 && d <= 2 * HAUTEUR_RANGEE ? gauche - 10 : 8; };

/** Les appareils voisins sur la bande de l'étiquette de `a`, avec ce qui les entoure, comptés dans le sens `sens`. */
function voisins(a, appareils, sens) {
  const haut = a.y - HAUT_ETIQUETTE - MARGE_BANDE, bas = a.y - BAS_ETIQUETTE + MARGE_BANDE;
  return appareils.filter((b) => b !== a && b.y - rayonAppareil(b.run) < bas && haut < b.y + rayonAppareil(b.run))
    .map((b) => [sens * b.x - rayonAppareil(b.run) - JEU, sens * b.x + rayonAppareil(b.run) + JEU]);
}

/** L'étiquette posée dans la place [u0, u1], comptée dans son sens. */
function etiquetteDans(u0, u1, gauche, titre, suite, mesurer) {
  const e = couperEtiquette(titre, suite, u1 - u0, mesurer);
  return { gauche, largeur: e.largeur, etiquette: { titre: e.titre, suite: e.suite, coupee: e.coupee, complet: `${titre}${suite}`,
    debut: gauche ? -u0 - e.largeur : u0, fin: gauche ? -u0 : u0 + e.largeur } };
}

/**
 * L1297 : l'étiquette d'un appareil dont le nom est coupé (« wa… ») : posée dans la première place, à droite puis à gauche, où le nom tient entier
 * entre les appareils voisins (deux étiquettes ne se croisent pas : chaque rangée a la sienne) ; nulle part assez de place : elle reste coupée. Un nom
 * entier ne bouge pas.
 */
function nomEntier(a, appareils, largeur, mesurer, maintenant) {
  const titre = etiquetteRun(a.run, a.eclair), sous = sousEtiquette(a.run, maintenant, a.vuA), suite = sous ? ` · ${sous}` : '';
  if (a.etiquette.titre === titre) return {};
  const large = mesurer(titre, 13);
  for (const sens of [1, -1]) {
    const obstacles = voisins(a, appareils, sens), bout = sens > 0 ? largeur - 8 : -a.bord;
    for (let u = sens * a.x + ecartEtiquette(a.run); u + large <= bout;) {
      const [u0, u1] = placeLibre(u, bout, obstacles);
      if (u1 - u0 >= large) return etiquetteDans(u0, u1, sens < 0, titre, suite, mesurer);
      u = u1 > u ? u1 + 0.01 : bout; // la place suivante, après l'obstacle qui ferme celle-ci
    }
  }
  return {};
}

/** Les boîtes des étiquettes posées (pour la vérification par mesure : aucune ne recouvre une autre, ni un appareil voisin). */
export function boitesEtiquettes(carte) {
  return carte.appareils.map((a) => ({ id: a.id, x: a.etiquette.debut, y: a.y - HAUT_ETIQUETTE, l: a.largeur, h: HAUT_ETIQUETTE - BAS_ETIQUETTE }));
}

/** Les boîtes des appareils avec ce qui les entoure (halo, disque d'un bloqué, anneaux d'un intégré). */
export function boitesAppareils(carte) {
  return carte.appareils.map((a) => { const n = rayonAppareil(a.run); return { id: a.id, x: a.x - n, y: a.y - n, l: 2 * n, h: 2 * n }; });
}
