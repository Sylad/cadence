// La page de la salle des machines (L1126/t1, passe « maquette + spec » du 10-12) : le HTML, le style et le dessin de la maquette validée
// (docs/maquettes/salle/demo-v2.html), nourris de la vue du serveur de `cadence salle` (flux /flux). Rien n'est rejoué : un appareil glisse dans
// sa colonne avec le temps passé dans son étape, saute à la colonne suivante quand l'étape change (0,6 s, sa traînée avec lui), un éclair marque
// une intégration, une ligne neuve entre dans le fil, un compteur qui change s'anime. Les règles (colonnes, cases, états) sont dans
// disposition.mjs et bord.mjs, sans DOM.
import { bandeauNonLues, libelleQuestions, caseDeLigne, casesDuRun, cielInconnu, CLE_TRI_OCEAN, couleurDuMot, etatsDeLaVue, journalDuRun, libelleEnVol, ligneRepliee, metaDuRun, motDe, panneDe as panneDeLaMachine, raisonNonLue, reponseQuestion, texteJour, texteQuestion, TITRE_HEURE_SEULE, titreReplies, trierOcean, triOcean } from './bord.mjs';
import { boitesEtiquettes, cleRun, colonnesDe, couleurAppareil, couper as couperTexte, disposerCarte, estQuestion, etiquetteRun, horsDuCiel, lueA, memoireCarte,
  questionAncienne, RANGEES_DEFAUT, recouvre, sousEtiquette, surLaCarte, texteLueA } from './disposition.mjs';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const PARAMS = new URLSearchParams(location.search), MESURE = PARAMS.has('mesure'), UNE_FOIS = MESURE || PARAMS.has('une-fois');
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
const hhmmss = (iso) => new Date(iso).toTimeString().slice(0, 8);
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
/** La durée du saut d'un appareil vers sa nouvelle colonne (salle.css : .appareil, .trainee) ; l'éclair part à l'arrivée. */
const TRAJET_MS = 600;
/** Les données sont relues toutes les 5 s (spec) : les durées et le glissement dans la colonne suivent. */
const RELIRE_MS = 5_000;
/** La durée d'un motif des rayures de la phase en cours (salle.css, @keyframes rayures, L1210). */
const RAYURES_MS = 1_500;
/**
 * L'instant du dessin, au pas de la relecture : deux dessins d'un même pas posent chaque appareil au même endroit (un redimensionnement ou un
 * clic pendant un saut de colonne ne relance pas le trajet à moitié fait, la traînée reste collée à l'appareil).
 */
const instant = () => Math.floor(horloge() / RELIRE_MS) * RELIRE_MS;
/**
 * L'horloge de la page est celle du serveur (spec v3) : l'heure de la vue, plus le temps écoulé depuis qu'elle est arrivée. Une salle dont
 * l'horloge diffère de celle du navigateur (ou une vue figée, rejouée par les tests) garde ses durées, ses éclairs et ses questions justes.
 */
let decalage = 0;
/**
 * Revue du 11-12 18 h 07 (mineur 5), maquette validée le 11-12 : quand le flux est coupé après la première vue, la page s'arrête à l'instant de la
 * coupure (`coupeA`, à l'horloge du serveur) — l'horloge ne tourne plus, donc ni les avions ni les durées n'avancent ; la vue qui revient la relance.
 */
let coupeA = null;
const horloge = () => coupeA ?? Date.now() + decalage;
const recevoir = (v) => { vue = v; coupeA = null; decalage = Date.parse(v.maintenant) - Date.now() || 0; };
/** Le fil montre les 12 derniers événements. */
const FIL = 12;

const canvas = document.createElement('canvas').getContext('2d');
const mesurer = (t, taille = 13, mono = false) => { canvas.font = `${taille}px ${mono ? '"B612 Mono", monospace' : 'B612, sans-serif'}`; return canvas.measureText(t).width; };

let vue = null, choisi = null, evVus = null, dureeRendu = 0, vuesRecues = 0, derniereVue = 0;
/** Rangées, réserves et colonnes de la carte, gardées d'une vue à l'autre (disposition.mjs). */
const memoire = memoireCarte();
/** Le statut de chaque run à la vue d'avant (les runs de cette vue seulement) : un run vu en vol puis intégré arrive à Intégré sous nos yeux. */
let statutsVus = new Map();
const cle = (e) => JSON.stringify([e.heure, e.type, e.machine, e.lot, e.texte, e.run ?? '', e.fois ?? 1]);
/** La clé du run d'un événement : celle de cleRun pour son run. */
const cleEv = (e) => (e.run ? cleRun({ machine: e.machine, id: e.run }) : '');
const tousRuns = () => (vue?.machines ?? []).flatMap((m) => m.runs);
/** Ce que la vue prouve des colonnes facultatives : « Revue » avec une source de moteur, « En prod » avec une livraison connue. */
const preuves = () => ({ revue: (vue.sources ?? []).includes('moteur'), prod: !!vue.prod });
/**
 * Ce qu'une machine dit sur sa ligne quand ses runs ne sont plus actuels : injoignable (la lecture échoue) ou figée (lue, mais son instantané
 * n'est plus réécrit), depuis quand ; rien pour une machine lue. Le détail (l'erreur) se lit au survol.
 */
const panneDe = (m) => panneDeLaMachine(m, horloge());
const detailPanne = (m) => (m.erreur ? `non lue : ${raisonNonLue(m)}${raisonNonLue(m).endsWith(m.erreur) ? '' : ` (${m.erreur})`}` : m.figeDepuis ? `${panneDe(m)} : son état n’est plus réécrit` : '');
/** L'heure de la lecture dont vient un run quand sa machine n'est plus lue à jour (L1126/t8 : dessiné en contour, « lue à HH:MM ») ; sinon rien. */
const lueADuRun = (r) => lueA(machineDe(r), r);
const machineDe = (r) => vue.machines.find((x) => x.nom === r.machine);

function choisir(id) {
  choisi = id;
  rendre();
  if (!MESURE) $('bord').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
}

/** Le run suivi par « À bord » : celui qu'on a choisi, sinon le plus récent des runs lus à jour (à défaut, de ceux d'une machine qu'on ne lit plus). */
function runSuivi() {
  const runs = tousRuns(), lus = runs.filter((r) => !lueADuRun(r));
  return runs.find((r) => cleRun(r) === choisi) ?? [...(lus.length ? lus : runs)].sort((a, b) => b.debut.localeCompare(a.debut) || b.id.localeCompare(a.id))[0];
}

/** Un compteur : sa valeur, animée une fois quand elle change (jamais à la première vue). */
function compteur(id, v) {
  const el = $(id), texte = String(v);
  if (el.textContent === texte) return;
  const premier = el.textContent === '–';
  el.textContent = texte;
  if (premier) return;
  el.classList.remove('change'); void el.offsetWidth; el.classList.add('change');
}

function enTete(etats) {
  const jour = (iso) => new Date(iso).toDateString() === new Date(vue.maintenant).toDateString();
  $('sous-titre').textContent = `${pluriel(vue.machines.length, 'machine')}, ${pluriel(vue.projets.length, 'projet')} : ce qui vole en ce moment, et l'altitude atteinte aujourd'hui.`;
  compteur('enVol', etats.enVol);
  // jamais un compte affirmé pour une machine qu'on ne lit pas (L1126/t8) : le libellé dit sur quoi il porte
  $('enVol-lib').textContent = libelleEnVol(etats);
  compteur('lances', vue.compteurs?.lances ?? tousRuns().filter((r) => jour(r.debut)).length);
  compteur('integres', vue.compteurs?.integresSeuls ?? vue.projets.reduce((t, p) => t + p.integresAujourdhui, 0));
  compteur('revues', vue.compteurs?.revues ?? 0);
  // L1186 (D-70) : le compteur du jour du dossier, la même ligne que la bande cadence-hud
  const j = texteJour(vue.jour), lj = $('jour');
  lj.hidden = j === null;
  if (lj.textContent !== (j ?? '')) lj.textContent = j ?? '';
  lj.classList.toggle('echec', !!vue.jour?.echec);
  // D-71 / L1189 : les questions de runs s'adressent au lead, pas à qui regarde la salle. Plus de bandeau ambre : une icône neutre « ? N » dans
  // l'en-tête ; chaque question (la plus ancienne d'abord, même sortie du ciel, spec v3 R5) et sa commande sont dans sa bulle (survol, focus, clic).
  questions(etats.question);
  // puis les machines qu'on ne lit pas à jour : depuis quand, pourquoi, et ce que montre leur ciel (runs inconnus, ou dernière lecture en contour)
  const nl = bandeauNonLues(vue, horloge()), b = $('nonlues');
  b.hidden = nl.length === 0;
  b.innerHTML = nl.map((g) => `<div>${g.noms.map((n) => `<b>${esc(n)}</b>`).join(' et ')} ${esc(g.texte)}</div>`).join('');
}

/**
 * L'icône des questions (L1189) : le compteur et la bulle. Une ligne par run, gardée d'une vue à l'autre (clé : sa machine et son id) et
 * mise à jour champ par champ : une vue poussée toutes les 2 s ne ferme pas la bulle et n'ôte pas le focus d'un run qu'on y a choisi au clavier,
 * même quand une autre question est répondue (revue L1189 : réécrire toute la bulle perdait le focus). Le run qui a le focus répondu, le focus
 * passe au suivant (ou au précédent, au dernier). Sans question, l'icône part et la bulle se referme : une question qui revient plus tard ne
 * rouvre pas la bulle d'elle-même.
 */
function questions(liste) {
  const w = $('questions'), bouton = $('questions-bouton'), bulle = $('questions-liste');
  w.hidden = liste.length === 0;
  if (w.hidden) { ouvrirQuestions(false); w.classList.remove('tue'); } // l'icône partie, rien ne la garde fermée pour la suivante
  $('questions-n').textContent = String(liste.length);
  bouton.setAttribute('aria-label', libelleQuestions(liste.length));
  const actif = bulle.contains(document.activeElement) ? document.activeElement : null;
  const avant = [...bulle.children], rangActif = actif ? avant.findIndex((d) => d.contains(actif)) : -1;
  const gardes = new Map(avant.map((d) => [d.dataset.cle, d])), vues = new Map();
  const lignes = liste.map((r) => {
    // deux runs de même clé (ne devrait pas arriver) restent deux lignes
    const base = cleRun(r), k = (vues.get(base) ?? 0) + 1, cle = k > 1 ? `${base}#${k}` : base;
    vues.set(base, k);
    let d = gardes.get(cle);
    gardes.delete(cle);
    if (!d) {
      d = document.createElement('div');
      d.dataset.cle = cle;
      d.innerHTML = '<span role="button" tabindex="0"></span><span></span><code></code>';
    }
    const [nom, texte, code] = d.children, rep = reponseQuestion(r);
    const champs = [[nom, etiquetteRun(r)], [texte, `${texteQuestion(r, horloge(), lueADuRun(r))} — ${rep.texte}`], [code, rep.commande ?? '']];
    for (const [el, t] of champs) if (el.textContent !== t) el.textContent = t;
    if (nom.dataset.run !== base) nom.dataset.run = base;
    code.hidden = !rep.commande;
    return d;
  });
  // dans l'ordre de la liste, sans jamais déplacer la ligne qui a le focus (la sortir du DOM, même un instant, l'ôterait : la bulle, montrée par
  // le seul focus, se cacherait et ne pourrait plus le rendre) : les autres se placent autour d'elle
  const ligneActive = actif && lignes.find((d) => d.contains(actif)), j = lignes.indexOf(ligneActive);
  if (ligneActive) {
    let ref = ligneActive;
    for (let i = j - 1; i >= 0; i--) { if (ref.previousSibling !== lignes[i]) ref.before(lignes[i]); ref = lignes[i]; }
    ref = ligneActive;
    for (let i = j + 1; i < lignes.length; i++) { if (ref.nextSibling !== lignes[i]) ref.after(lignes[i]); ref = lignes[i]; }
  } else lignes.forEach((d, i) => { if (bulle.children[i] !== d) bulle.insertBefore(d, bulle.children[i] ?? null); });
  // le run qui a le focus est répondu : le focus passe, avant que sa ligne parte, au run qui le suivait (ou au précédent, ou à la première ligne)
  if (actif && !ligneActive) {
    const restent = new Set(lignes), suivant = avant.slice(rangActif + 1).find((d) => restent.has(d)) ?? avant.slice(0, rangActif).reverse().find((d) => restent.has(d)) ?? lignes[0];
    suivant?.querySelector('[data-run]').focus({ preventScroll: true });
  }
  for (const d of gardes.values()) d.remove();
}

/** La bulle est-elle montrée (survol, focus ou clic, sans Échap) ? `aria-expanded` le dit, quelle que soit la façon dont elle s'est ouverte. */
const bulleMontree = () => !$('questions').hidden && getComputedStyle($('questions-liste')).display !== 'none';
const direMontree = () => setTimeout(() => $('questions-bouton').setAttribute('aria-expanded', String(bulleMontree())));

/** Ouvre ou ferme la bulle des questions au clic (le toucher n'a pas de survol) ; Échap la ferme aussi quand elle n'est montrée que par le survol ou le focus. */
function ouvrirQuestions(ouvert) {
  const w = $('questions');
  w.classList.toggle('ouvert', ouvert);
  if (ouvert) w.classList.remove('tue');
  $('questions-bouton').setAttribute('aria-expanded', String(ouvert));
  direMontree();
}
// fermer au clic doit fermer pour de bon : le bouton garde le focus et la souris, que le survol et le focus ne la rouvrent pas (« tue » jusqu'à la sortie)
$('questions-bouton').addEventListener('click', () => { const ouvert = !$('questions').classList.contains('ouvert'); ouvrirQuestions(ouvert); $('questions').classList.toggle('tue', !ouvert); direMontree(); });
document.addEventListener('click', (ev) => { if (!ev.target.closest?.('#questions')) ouvrirQuestions(false); });
// Échap : la bulle montrée se ferme ; un focus qui était dans la bulle revient sur l'icône (il ne se perd pas dans une bulle cachée). Bulle
// fermée, Échap ne fait rien (revue L1189 : tapé ailleurs, il la gardait fermée au prochain focus ou survol de l'icône)
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || !bulleMontree()) return;
  const dedans = $('questions-liste').contains(document.activeElement);
  $('questions').classList.add('tue');
  ouvrirQuestions(false);
  if (dedans) $('questions-bouton').focus();
});
// la bulle fermée (Échap, clic) le reste tant que la souris ou le focus est sur l'icône : elle se rouvre au prochain survol ou au prochain focus
$('questions').addEventListener('mouseleave', () => { if (!$('questions').contains(document.activeElement)) $('questions').classList.remove('tue'); direMontree(); });
$('questions').addEventListener('focusout', (ev) => { if (!$('questions').contains(ev.relatedTarget) && !$('questions').matches(':hover')) $('questions').classList.remove('tue'); direMontree(); });
$('questions').addEventListener('mouseenter', direMontree);
$('questions').addEventListener('focusin', direMontree);

/** La carte des routes (600 px et plus), dessinée comme la maquette. Appareils et traînées sont gardés d'une vue à l'autre. */
function carte() {
  const fig = $('fig'), svg = $('carte'), largeur = fig.clientWidth;
  if (!largeur) return;
  const c = disposerCarte(vue.machines, largeur, mesurer, instant(), memoire, preuves()), C = (n) => css(n), petit = largeur < 760;
  svg.setAttribute('viewBox', `0 0 ${largeur} ${c.hauteur}`);
  svg.setAttribute('height', String(c.hauteur));
  let fond = svg.querySelector('#fond'), trainees = svg.querySelector('#trainees'), avions = svg.querySelector('#avions');
  if (!fond) {
    [fond, trainees, avions] = ['fond', 'trainees', 'avions'].map((id) => { const g = document.createElementNS(NS, 'g'); g.id = id; return g; });
    svg.append(fond, trainees, avions);
  }
  const rose = (nom) => nom === 'Intégré' || nom === 'En prod';
  let o = '';
  for (let r = 1; r <= 4; r++) o += `<circle cx="${largeur / 2}" cy="${c.hauteur * 1.9}" r="${c.hauteur * 0.5 * r}" fill="none" stroke="${C('--edge')}" stroke-dasharray="2 7"/>`;
  c.colonnes.forEach((col, i) => {
    const y = c.yLibelle + c.libelles.lignes[i] * 18;
    o += `<line x1="${col.x}" y1="${c.haut}" x2="${col.x}" y2="${c.hauteur - 22}" stroke="${C('--edge')}"/>`;
    o += `<text class="lib-col" data-etiquette x="${col.x}" y="${y}" text-anchor="middle" fill="${C(rose(col.nom) ? '--mag' : '--dim')}" font-size="${petit ? 11 : 13}">${esc(col.nom)}</text>`;
  });
  for (const r of c.routes) o += route(r, vue.machines.find((m) => m.nom === r.nom), c, C, rose);
  fond.innerHTML = o;
  appareils(avions, trainees, c, C);
}

/** La ligne d'une machine : son nom et son sous-titre (config), sa route et ses balises ; en pointillé ambre quand elle n'est plus lue. */
function route(r, m, c, C, rose) {
  const x0 = r.balises[0]?.x ?? c.gauche, x1 = r.balises.at(-1)?.x ?? c.largeur - 40, place = c.gauche - 24, panne = panneDe(m);
  let o = `<text class="nom-machine" data-etiquette x="14" y="${r.y - 4}" fill="${C(panne ? '--amber' : '--green')}" font-size="16" font-weight="700">${esc(couper(m.nom, place, 16))}</text>`;
  // dans la marge de gauche, sous le nom : la description, ou à sa place l'état de la route (comme la carte d'un téléphone) — jamais sur une rangée
  // d'appareil ni sur une étiquette, et dans la voie de sa machine (vu sur la vraie salle le 11-12 : deux machines injoignables l'une sur l'autre)
  const t = panne || (m.enLecture ? 'lecture…' : '');
  // la description, coupée à ses « · » sur deux lignes au plus, comme la maquette (« carte graphique », « 32 cœurs »)
  if (m.libelle && !t) o += `<text class="desc-machine" data-etiquette x="14" y="${r.y + 16}" fill="${C('--dim')}" font-size="12">`
    + `${decouper(m.libelle, place).map((l, i) => `<tspan x="14" dy="${i ? 15 : 0}">${esc(l)}</tspan>`).join('')}</text>`;
  const trait = panne || m.enLecture ? ' stroke-dasharray="6 6"' : '';
  o += `<line class="route${panne ? ' panne' : ''}" x1="${x0}" y1="${r.y}" x2="${x1}" y2="${r.y}" stroke="${C(panne ? '--amber' : m.enLecture ? '--edge' : '--mag')}" stroke-opacity="${panne ? 1 : 0.45}" stroke-width="2"${trait}/>`;
  if (!m.enLecture) for (const b of r.balises) o += `<path d="M${b.x} ${r.y - 6}l6 6-6 6-6-6z" fill="#05080d" stroke="${C(rose(b.nom) ? '--mag' : '--cyan')}" stroke-width="1.5"/>`;
  // « non lue depuis 09:00 » (sur deux lignes quand la marge est étroite) ; le détail au survol
  const lignes = t && mesurer(t, 12) > place && t.includes(' depuis ') ? [t.slice(0, t.indexOf(' depuis ')), t.slice(t.indexOf(' depuis ') + 1)] : [t];
  if (t) o += `<text class="etat-route" data-etiquette x="14" y="${r.y + 16}" fill="${C(panne ? '--amber' : '--dim')}" font-size="12"><title>${esc(detailPanne(m) || t)}</title>`
    + `${lignes.map((l, i) => `<tspan x="14" dy="${i ? 15 : 0}">${esc(couper(l, place, 12))}</tspan>`).join('')}</text>`;
  // L1126/t8 : le ciel d'une machine qu'on ne lit pas n'est jamais vide et muet — sans appareil dessiné, il dit que ses runs sont inconnus
  const inconnu = cielInconnu(m);
  if (inconnu && !surLaCarte(m, instant(), tousRuns()).length) o += `<text class="ciel-inconnu" data-etiquette x="${(x0 + x1) / 2}" y="${r.y - 12}" text-anchor="middle" fill="${C('--amber')}" font-size="13">${esc(couper(inconnu, x1 - x0, 13))}</text>`;
  return o;
}

/** Un texte coupé (…) pour tenir dans `max` px. */
const couper = (t, max, taille) => couperTexte(t, max, (x) => mesurer(x, taille));
/** Une description sur deux lignes au plus, coupée à son premier « · » comme la maquette v3 (la carte graphique, puis les cœurs). */
const decouper = (t, max) => (!t.includes(' · ') ? [couper(t, max, 12)]
  : [t.slice(0, t.indexOf(' · ')), t.slice(t.indexOf(' · ') + 3)].map((l) => couper(l, max, 12)));

/** Un élément SVG gardé d'une vue à l'autre (clé data-run), créé sans transition : un appareil neuf apparaît à sa place, il ne glisse pas depuis 0. */
function garde(parent, id, classe, gardes) {
  gardes.add(id);
  let g = parent.querySelector(`:scope > [data-run="${CSS.escape(id)}"]`);
  if (g) return { g, neuf: false };
  g = document.createElementNS(NS, 'g');
  g.setAttribute('class', classe); g.dataset.run = id;
  g.style.transition = 'none';
  parent.append(g);
  return { g, neuf: true };
}

function appareils(avions, trainees, c, C) {
  const gardes = new Set(), suivi = runSuivi(), suiviId = suivi && cleRun(suivi), neufs = [];
  for (const a of c.appareils) {
    const r = a.run, grise = !!a.vuA, col = C(couleurAppareil(r, a.colonne, grise)), e = a.etiquette, tx = (a.gauche ? e.fin : e.debut) - a.x, ancre = a.gauche ? 'end' : 'start';
    // la traînée part de la première balise et s'allonge avec l'appareil (sa largeur glisse en même temps que lui)
    const { g: t } = garde(trainees, a.id, 'trainee', gardes);
    if (!t.firstChild) t.innerHTML = '<rect x="0" y="-1.5" height="3" rx="1.5" fill-opacity=".55"/>';
    t.firstChild.setAttribute('fill', col);
    const { g, neuf } = garde(avions, a.id, 'appareil', gardes);
    if (neuf) { g.setAttribute('tabindex', '0'); g.setAttribute('role', 'button'); t.firstChild.style.transition = 'none'; t.style.transition = 'none'; neufs.push(g, t, t.firstChild); }
    // arrivé à Intégré sous nos yeux : l'éclair part quand l'appareil y arrive, pas pendant le trajet
    if (a.eclair && !neuf && statutsVus.has(a.id) && statutsVus.get(a.id) !== 'fini') {
      g.classList.add('arrive');
      setTimeout(() => g.classList.remove('arrive'), TRAJET_MS + 1_200);
    }
    const dit = a.eclair ? 'intégré' : grise ? `${a.colonne}, ${sousEtiquette(r, horloge(), a.vuA)}` : `${a.colonne}, ${r.statut !== 'vol' ? sousEtiquette(r, horloge()) || r.raison : 'en vol'}`;
    g.setAttribute('aria-label', `${etiquetteRun(r)} : ${dit}`);
    g.classList.toggle('choisi', a.id === suiviId);
    g.classList.toggle('grise', grise);
    g.classList.toggle('contour', grise);
    g.dataset.statut = r.statut; g.dataset.colonne = a.colonne;
    // le contenu n'est réécrit que s'il change : choisir un run, ou relire la même vue, n'interrompt ni trajet ni éclair
    // L1189 (D-71) : une question s'adresse au lead ; l'avion reste ambre (son état), mais son texte « question posée · hors place » est gris
    const colSuite = !grise && !a.eclair && estQuestion(r) ? C('--dim') : col;
    const sig = JSON.stringify([r.statut, a.eclair, col, colSuite, tx, ancre, e.titre, e.suite, e.complet, grise]);
    // une ligne au-dessus de l'appareil, comme la maquette : le nom projet:lot, puis ce qu'il faut savoir (question posée, bloqué depuis N min) ;
    // coupée par la disposition quand un appareil voisin est sur son chemin, elle dit alors son texte entier au survol (title)
    const texte = `${e.coupee ? `<title>${esc(e.complet)}</title>` : ''}<text x="${tx}" y="-9" text-anchor="${ancre}" font-size="13"><tspan fill="${a.eclair || grise ? col : C('--ink')}">${esc(e.titre)}</tspan>`
      // la suite (bloqué, « lue à HH:MM ») dans la couleur de l'appareil ; une question en gris (L1189)
      + `<tspan class="mono" fill="${colSuite}" font-size="12"${r.statut === 'bloque' ? ' font-weight="700"' : ''}>${esc(e.suite)}</tspan></text>`;
    if (g.dataset.sig !== sig) {
      g.dataset.sig = sig;
      g.innerHTML = (r.statut === 'bloque' ? `<circle r="20" fill="${col}" fill-opacity=".15" stroke="${col}" stroke-width="1.5"/>` : '')
        + (a.eclair ? `<g class="anneaux"><circle r="16" fill="none" stroke="${col}" stroke-width="2.5"/><circle r="30" fill="none" stroke="${col}" stroke-width="1.5" stroke-opacity=".5"/></g>`
          + `<circle class="eclat" r="16" fill="none" stroke="${col}" stroke-width="3"/>` : '')
        // resté de la dernière lecture d'une machine qu'on ne lit plus (L1126/t8) : l'avion en contour, son halo en pointillés
        + (grise ? `<path d="M10 0L-7 -7L-3 0L-7 7Z" fill="#05080d" stroke="${col}" stroke-width="1.6"/><circle class="halo" r="13" fill="none" stroke="${col}" stroke-opacity=".35" stroke-dasharray="3 3"/>`
          : `<path d="M10 0L-7 -7L-3 0L-7 7Z" fill="${col}"/><circle class="halo" r="13" fill="none" stroke="${col}" stroke-opacity=".35"/>`)
        + `<g class="etiquette" data-etiquette>${texte}</g>`;
    }
    g.style.transform = `translate(${a.x}px, ${a.y}px)`;
    t.style.transform = `translate(${a.depart}px, ${a.y}px)`;
    t.firstChild.style.width = `${Math.max(0, a.x - a.depart)}px`;
  }
  for (const g of [...avions.children, ...trainees.children]) if (!gardes.has(g.dataset.run)) g.remove();
  if (neufs.length) { avions.getBoundingClientRect(); for (const el of neufs) el.style.transition = ''; }
  if (MESURE) avions.dataset.boites = JSON.stringify(boitesEtiquettes(c));
}

/**
 * Téléphone : une carte par machine, ses balises puis une ligne par run. Chaque ligne a une hauteur fixe et la carte d'une machine réserve ses
 * lignes comme la route réserve ses rangées (créneaux, 5 par défaut, jamais moins que le plus haut compte vu) : rien ne saute.
 */
const lignesVues = new Map();
function cartesEtroites() {
  const suivi = runSuivi(), suiviId = suivi && cleRun(suivi), balises = colonnesDe(vue.machines, preuves(), memoire.colonnes);
  memoire.colonnes = balises;
  $('cartes-etroites').innerHTML = vue.machines.map((m) => {
    // ses runs du jour, finis compris ; abandonnés et remplacés sont sous le ciel ; une question de plus de 2 h n'est que sous l'icône des questions,
    // comme sur la carte (spec v3 R5, revue L1189 : sinon 7 lignes « question posée · hors place » restaient à 390 px)
    const runs = m.runs.filter((r) => !questionAncienne(r, horloge()) && !horsDuCiel(r, horloge(), tousRuns(), lueA(m, r)));
    const n = Math.max(m.creneaux ?? RANGEES_DEFAUT, lignesVues.get(m.nom) ?? 0, runs.length);
    lignesVues.set(m.nom, n);
    const panne = panneDe(m), detail = panne || m.libelle;
    const corps = m.enLecture ? '<p class="libre">lecture…</p>'
      : runs.length ? `<ul class="lignes-runs">${runs.map((r) => ligneRun(r, suiviId, lueA(m, r))).join('')}</ul>`
        // une machine qu'on ne lit pas ne dit jamais « aucun run » (L1126/t8)
        : `<p class="libre${cielInconnu(m) ? ' inconnu' : ''}">${esc(cielInconnu(m) || 'aucun run')}</p>`;
    return `<div class="machine${panne ? ' panne-m' : ''}"><div class="mt"><b>${esc(m.nom)}</b><span class="md" title="${esc(detailPanne(m) || detail)}">${esc(detail)}</span></div>`
      + `<div class="balises">${balises.map((b) => `<span class="balise${b === 'Intégré' || b === 'En prod' ? ' integ' : ''}" title="${esc(b)}">${esc(b)}</span>`).join('')}</div>`
      + `<div class="corps" style="--lignes:${n}">${corps}</div></div>`;
  }).join('');
}

function ligneRun(r, suiviId, vuA) {
  const sans = r.statut === 'fini' && !r.integre; // fini sans intégration : ni éclair ni magenta, réservés à l'intégration (revue L1126)
  const av = sans ? '✓' : { vol: '✈', attend: '✈', bloque: '⛔', fini: '⚡' }[r.statut];
  const etat = [r.etape.toLowerCase(), sousEtiquette(r, horloge(), vuA) || (r.statut === 'vol' ? '' : r.raison)].filter(Boolean).join(' · ');
  return `<li class="lr ${r.statut}${estQuestion(r) ? ' pour-lead' : ''}${sans ? ' sans' : ''}${vuA ? ' grise' : ''}${cleRun(r) === suiviId ? ' choisi' : ''}" data-run="${esc(cleRun(r))}" role="button" tabindex="0"><span class="av" aria-hidden="true">${av}</span>`
    + `<span class="n" data-etiquette title="${esc(etiquetteRun(r))}">${esc(etiquetteRun(r))}</span><span class="d" data-etiquette>${esc(hhmm(r.debut))}</span>`
    + `<span class="e" data-etiquette title="${esc(etat)}">${esc(etat)}</span></li>`;
}

/** Sous le ciel : « Aucun run en vol » quand il est vide, et la ligne repliée des runs abandonnés, avec la commande pour nettoyer chacun. */
function sousLeCiel(etats) {
  $('vide').hidden = !etats.aucun;
  $('vide').textContent = etats.vide;
  const el = $('abandonnes'), n = etats.abandonnes.length;
  el.hidden = n === 0;
  el.querySelector('summary').textContent = titreReplies(etats.abandonnes);
  el.querySelector('ul').innerHTML = etats.abandonnes.map((x) => { const l = ligneRepliee(x, horloge()); return `<li>${esc(l.texte)}${l.commande ? ` <code>${esc(l.commande)}</code>` : ''}</li>`; }).join('');
}

/** « À bord » : le run suivi, les cases de la maquette (celles qu'une source non déclarée remplirait sont absentes), les 4 dernières lignes de son journal. */
function aBord() {
  const r = runSuivi();
  $('bord-nom').textContent = r ? etiquetteRun(r) : '—';
  const vuA = r && lueADuRun(r);
  $('bord-meta').textContent = r ? `${metaDuRun(r, vue)}${vuA ? ` · ${texteLueA(vuA, horloge())}` : ''}` : '';
  $('bord-meta').title = $('bord-meta').textContent;
  if (!r) { $('chaine').innerHTML = ''; $('bord-journal').innerHTML = ''; return; }
  const cases = casesDuRun(r, vue, horloge(), !!vuA);
  $('chaine').style.gridTemplateColumns = matchMedia('(max-width:820px)').matches ? '' : `repeat(${cases.length},minmax(0,1fr))`;
  // L1210 : la chaîne est réécrite à chaque vue et chaque relecture ; ses rayures reprennent à la phase de l'horloge de la page, pas à zéro (aucun saut).
  // Machine non lue : rien ne court, les rayures sont immobiles (.chain.fige).
  $('chaine').classList.toggle('fige', !!vuA);
  const phase = performance.now() % RAYURES_MS;
  $('chaine').style.setProperty('--phase', `${-phase}ms`);
  $('chaine').innerHTML = cases.map((c) => `<div class="st ${c.etat}" style="--c:var(${c.couleur})"><b>${esc(c.nom)}</b><i>${esc(c.quoi)}</i><div class="pb"><span></span></div>`
    + `<span class="ss" title="${esc(c.texte)}">${esc(c.texte)}</span></div>`).join('');
  // L'animation ne démarre qu'à l'image suivante, plus tard que la lecture de l'horloge ci-dessus (60 à 80 ms sur une machine chargée) : son départ est
  // recalé sur la ligne de temps du document, la phase ne dépend plus de ce retard (--phase reste le repli d'un navigateur sans getAnimations).
  // Une période plus tôt : l'horloge lue peut devancer la dernière image ; un départ encore à venir laisserait les rayures à zéro jusqu'à l'image suivante.
  for (const a of $('chaine').querySelector('.st.on .pb>span')?.getAnimations?.() ?? []) a.startTime = phase - RAYURES_MS;
  // comme la maquette : l'heure, la case de la chaîne qui a écrit la ligne (dans sa couleur), le texte
  $('bord-journal').innerHTML = journalDuRun(r, vue.evenements, 4, tousRuns()).map((e) => { const k = caseDeLigne(e); return `<li><span class="t">${hhmmss(e.heure)}</span>`
    + `<span style="color:var(${k.couleur})">${esc(k.nom)}</span><span title="${esc(e.texte)}">${esc(e.texte)}</span></li>`; }).join('');
}

function fil() {
  const evs = vue.evenements.slice(0, FIL);
  $('fil').innerHTML = evs.length ? evs.map((e) => {
    const neuf = evVus && !evVus.has(cle(e));
    return `<li class="${neuf ? 'neuf' : ''}${e.panne ? ' panne' : ''}"${e.run ? ` data-run="${esc(cleEv(e))}"` : ''}><span class="t"${e.heureSeule ? ` title="${esc(TITRE_HEURE_SEULE)}"` : ''}>${hhmm(e.heure)}</span>`
      + `<span class="k" style="color:var(${couleurDuMot(e.type)})">${esc(motDe(e.type))}</span><span class="x" title="${esc([e.machine, e.lot, e.texte].filter(Boolean).join(' '))}">${esc([e.machine, e.lot, e.texte].filter(Boolean).join(' '))}</span></li>`;
  }).join('') : '<li class="vide-fil">Aucun événement dans les dernières 24 h.</li>';
  evVus = new Set(vue.evenements.map(cle));
}

/**
 * Le tri de l'océan (D-63) : « commits » par défaut, ou le choix gardé dans le navigateur. Un navigateur qui refuse localStorage garde le choix
 * le temps de la page.
 */
let tri = 'commits';
try { tri = triOcean(localStorage.getItem(CLE_TRI_OCEAN)); } catch { /* localStorage refusé : le défaut */ }
function trier(choix) {
  tri = triOcean(choix);
  try { localStorage.setItem(CLE_TRI_OCEAN, tri); } catch { /* le choix vaut pour cette page */ }
  if (vue) ocean();
}

/**
 * L'océan : les commits des 30 derniers jours de chaque projet, du plus grand au plus petit compte, ou dans l'ordre priority: (le sélecteur
 * « Trier : commits · priorité » de l'en-tête, dont le bouton actif est dit par aria-pressed et souligné).
 */
function ocean() {
  for (const b of document.querySelectorAll('#tri button')) b.setAttribute('aria-pressed', String(b.dataset.tri === tri));
  const max = Math.max(1, ...vue.projets.map((p) => p.commits30 ?? 0));
  $('echelle').innerHTML = trierOcean(vue.projets, tri).map((p) => `<div class="bar"><span class="n" title="${esc(p.nom)}">${esc(p.nom)}</span><span class="track"><span class="fill" style="width:${((p.commits30 ?? 0) / max * 100).toFixed(1)}%;display:block">`
    + `</span></span><span class="v">${p.commits30 ?? '—'}</span></div>`).join('') || '<p class="dim">Aucun projet dans ce dossier.</p>';
}

function rendre() {
  if (!vue) return;
  const t0 = performance.now();
  document.body.classList.remove('charge');
  document.body.classList.toggle('faux', !!vue.erreur);
  $('panne').hidden = !vue.erreur;
  if (vue.erreur) $('panne-texte').textContent = vue.erreur;
  const etats = etatsDeLaVue(vue, horloge());
  enTete(etats);
  carte(); cartesEtroites(); sousLeCiel(etats); aBord(); fil(); ocean();
  statutsVus = new Map(tousRuns().map((r) => [cleRun(r), r.statut])); // les runs de cette vue seulement : rien ne s'accumule de la nuit
  dureeRendu = performance.now() - t0;
  if (MESURE) mesurer2();
}

/** ?mesure : les boîtes posées des étiquettes visibles, deux à deux, et le défilement horizontal, écrits dans #mesure (lus par les tests). */
function mesurer2() {
  const visibles = [...document.querySelectorAll('[data-etiquette]')].map((el) => ({ el, b: el.getBoundingClientRect() })).filter((x) => x.b.width && x.b.height);
  const chevauchements = [];
  for (let i = 0; i < visibles.length; i++) for (let j = i + 1; j < visibles.length; j++) {
    const a = visibles[i].b, b = visibles[j].b;
    if (recouvre({ x: a.x, y: a.y, l: a.width, h: a.height }, { x: b.x, y: b.y, l: b.width, h: b.height })) chevauchements.push([visibles[i].el.textContent, visibles[j].el.textContent]);
  }
  $('mesure').textContent = JSON.stringify({ largeur: innerWidth, etiquettes: visibles.length, chevauchements, sousAppareil: sousAppareils(),
    defilement: document.documentElement.scrollWidth > innerWidth, appareils: document.querySelectorAll('#avions .appareil').length,
    lignes: document.querySelectorAll('.lr').length, bloques: new Set([...document.querySelectorAll('#avions .appareil[data-statut="bloque"], .lr.bloque')].map((el) => el.dataset.run)).size,
    police: document.fonts.check('13px B612'), rendreMs: Math.round(dureeRendu) });
}

/** Les étiquettes d'appareil qui passent sous un autre appareil ou ce qui l'entoure (halo, disque d'un bloqué, anneaux) : boîtes posées. */
function sousAppareils() {
  const apps = [...document.querySelectorAll('#avions .appareil')].map((g) => ({ g, e: g.querySelector('[data-etiquette]').getBoundingClientRect(),
    formes: [...g.querySelectorAll(':scope > path, :scope > circle:not(.eclat), :scope > .anneaux circle')].map((f) => f.getBoundingClientRect()) }));
  const touche = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return apps.flatMap((a) => apps.filter((b) => b !== a && a.e.width && b.formes.some((f) => touche(a.e, f))).map((b) => [a.g.dataset.run, b.g.dataset.run]));
}

/** Pour les tests dans un vrai navigateur : la durée du dernier rendu et ce que la page garde d'une vue à l'autre (rien ne doit croître). */
window.salleEtat = () => ({ vues: vuesRecues, coupe: coupeA, rendreMs: dureeRendu, rangs: memoire.rangs.size, statuts: statutsVus.size, evVus: evVus?.size ?? 0,
  noeuds: document.getElementsByTagName('*').length });

document.addEventListener('click', (ev) => { const el = ev.target.closest('[data-run]'); if (el) choisir(el.dataset.run); });
$('tri').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-tri]'); if (b) trier(b.dataset.tri); });
document.addEventListener('keydown', (ev) => { const el = ev.target.closest?.('[data-run]'); if (el && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); choisir(el.dataset.run); } });
new ResizeObserver(() => { if (vue) carte(); }).observe($('fig')); // avant la première vue, rien à dessiner
/** La relecture périodique : jamais pendant un saut de colonne (une vue vient d'arriver). */
function relire() { if (coupeA === null && performance.now() - derniereVue > 2 * TRAJET_MS) rendre(); } // flux coupé : rien n'avance
if (!UNE_FOIS) setInterval(relire, RELIRE_MS); // les durées et le glissement dans la colonne ; aucun saut de colonne sans vue neuve
// Chargement : les squelettes restent une seconde au plus ; sans vue passé ce délai, la page dit qu'elle attend le serveur.
setTimeout(() => { if (!vue) { document.body.classList.remove('charge'); $('connexion').hidden = false; $('connexion').textContent = 'La salle attend sa première lecture (cadence salle arrêté ?)…'; } }, 1_000);

/** ?une-fois (captures, mesure) : une seule lecture de /vue, sans flux ouvert ; sinon le flux en direct. */
function brancher() {
  if (UNE_FOIS) { fetch('vue').then((r) => r.json()).then((v) => { recevoir(v); $('connexion').hidden = true; rendre(); }); return; }
  const flux = new EventSource('flux');
  flux.onmessage = (m) => { $('connexion').hidden = true; recevoir(JSON.parse(m.data)); vuesRecues++; derniereVue = performance.now(); rendre(); };
  flux.onerror = () => {
    $('connexion').hidden = false;
    if (!vue) $('connexion').textContent = 'Connexion au serveur perdue (cadence salle arrêté ?) : nouvel essai en cours…';
    else if (coupeA === null) {
      // l'instant de la coupure, une fois : les essais suivants qui échouent ne le déplacent pas
      coupeA = horloge();
      $('connexion').textContent = `Connexion au serveur perdue à ${hhmmss(coupeA)} (cadence salle arrêté ?) : la page reste à cet instant, les avions et les durées n’avancent plus. Nouvel essai en cours…`;
      rendre();
    }
    // un flux que le navigateur a fermé pour de bon (réponse d'erreur du serveur) ne réessaie plus seul : on le rouvre
    if (flux.readyState === EventSource.CLOSED) setTimeout(brancher, 3_000);
  };
}
document.fonts.load('13px B612').finally(() => { document.fonts.load('12px "B612 Mono"').finally(brancher); });
