// La page de la salle des machines (L1126). Elle reçoit la vue du serveur de `cadence salle` (flux /flux) et ne bouge que quand la vue change :
// un appareil glisse vers la balise de sa nouvelle étape (0,6 s, sa traînée avec lui), un éclair marque une intégration quand l'appareil arrive
// à Intégré, une ligne neuve entre dans le fil. Rien d'autre ne bouge, et rien ne saute : la ligne d'alerte, la carte et « À bord » gardent leur
// hauteur quelle que soit la vue (L1126/t1).
import { boitesEtiquettes, cleRun, COLONNES_CADENCE, couper as couperTexte, ordreColonnes, depuisBloque, disposerCarte, duree, etiquetteRun, memoireCarte, minutesDepuis, perimeDepuis, RANGEES_DEFAUT, recouvre, sousEtiquette } from './disposition.mjs';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const PARAMS = new URLSearchParams(location.search), MESURE = PARAMS.has('mesure'), UNE_FOIS = MESURE || PARAMS.has('une-fois');
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
const hhmmss = (iso) => new Date(iso).toTimeString().slice(0, 8);
const minutes = (iso) => minutesDepuis(iso, Date.now());
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const COULEUR = { vol: '--green', attend: '--amber', bloque: '--red', fini: '--mag' };
const PIRE = { bloque: 3, attend: 2, vol: 1 };
const TYPES = { lance: 'lancé', integration: 'intégration', integre: 'intégré', bloque: 'bloqué', etape: 'étape', question: 'question' };
const ETAPES = {
  Lancé: ['--cyan', 'worktree, brief du lot'], Maquette: ['--amber', 'maquette posée à l’humain'], Session: ['--green', 'lit, code, lance les tests ciblés'],
  Porte: ['--ink', 'build et tests de cadence.yaml'], Revue: ['--ink', 'relecture du diff, verdict'], Intégré: ['--mag', 'rebasé, poussé sur la cible'],
  QA: ['--ink', 'QA après livraison'],
};
/** La durée du trajet d'un appareil vers sa nouvelle balise (salle.css : .appareil, .trainee) ; l'éclair part à l'arrivée. */
const TRAJET_MS = 600;

const canvas = document.createElement('canvas').getContext('2d');
const mesurer = (t, taille = 13, mono = false) => { canvas.font = `${taille}px ${mono ? '"B612 Mono", monospace' : 'B612, sans-serif'}`; return canvas.measureText(t).width; };

let vue = null, choisi = null, evVus = null, dernierEv = '', dureeRendu = 0, vuesRecues = 0;
/** Rangées, réserves et colonnes de la carte, gardées d'une vue à l'autre (disposition.mjs). */
const memoire = memoireCarte();
/** Le statut de chaque run à la vue d'avant (les runs de cette vue seulement) : un run vu en vol puis intégré arrive à Intégré sous nos yeux. */
let statutsVus = new Map();
const cle = (e) => JSON.stringify([e.heure, e.type, e.machine, e.lot, e.texte, e.run ?? '']);
/** La clé du run d'un événement : celle de cleRun pour son run. */
const cleEv = (e) => (e.run ? cleRun({ machine: e.machine, id: e.run }) : '');
const tousRuns = () => (vue?.machines ?? []).flatMap((m) => m.runs);
/**
 * Ce qu'une machine dit quand ses runs ne sont plus actuels : injoignable (la lecture échoue), ou figée (lue, mais son instantané n'est plus
 * réécrit : portable fermé, synchro arrêtée) ; rien pour une machine lue.
 */
const panneDe = (m) => (m.erreur ? `injoignable : ${m.erreur}` : m.figeDepuis ? `figée depuis ${hhmm(m.figeDepuis)} : son état n’est plus réécrit` : '');
/** Depuis quand le run suivi n'est plus actuel (machine figée ou injoignable). */
const vuADe = (r) => { const m = vue.machines.find((x) => x.nom === r.machine); return m && perimeDepuis(m); };

function choisir(id) {
  choisi = id;
  rendre();
  if (!MESURE) $('bord').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
}

/** Le run suivi par « À bord » : celui qu'on a choisi, sinon le premier bloqué, sinon le premier en vol, sinon le plus récent. */
function runSuivi() {
  const runs = tousRuns();
  return runs.find((r) => cleRun(r) === choisi) ?? runs.find((r) => r.statut === 'bloque') ?? runs.find((r) => r.statut !== 'fini') ?? runs[0];
}

function enTete() {
  const runs = tousRuns(), n = (s) => runs.filter((r) => r.statut === s).length;
  const integres = vue.projets.reduce((t, p) => t + p.integresAujourdhui, 0);
  const lecture = vue.machines.filter((m) => m.enLecture), injoignables = vue.machines.filter((m) => m.erreur).length;
  const figees = vue.machines.filter((m) => !m.erreur && m.figeDepuis).length;
  const pannes = vue.evenements.filter((e) => e.panne).length;
  const dernier = vue.evenements.find((e) => !e.panne), neuf = dernier && cle(dernier) !== dernierEv && dernierEv !== '';
  if (dernier) dernierEv = cle(dernier);
  const parts = [`${vue.machines.length} machine${vue.machines.length > 1 ? 's' : ''}`, `${vue.projets.length} projet${vue.projets.length > 1 ? 's' : ''}`];
  if (injoignables) parts.push(`${injoignables} injoignable${injoignables > 1 ? 's' : ''}`);
  if (figees) parts.push(`${figees} figée${figees > 1 ? 's' : ''}`);
  if (pannes) parts.push(`${pannes} source${pannes > 1 ? 's' : ''} illisible${pannes > 1 ? 's' : ''}`);
  if (lecture.length) parts.push(`lecture de ${lecture.map((m) => m.nom).join(', ')}…`);
  parts.push(dernier ? `dernier événement ${hhmmss(dernier.heure)}` : 'aucun événement aujourd’hui');
  $('sous-titre').innerHTML = `<span class="pouls${neuf ? ' bat' : ''}${injoignables || figees || pannes ? ' ambre' : ''}"></span>${esc(parts.join(' · '))}`;
  $('sous-titre').title = parts.join(' · ');
  const chiffres = { vol: [n('vol'), ''], bloque: [n('bloque'), 'rouge'], attend: [n('attend'), 'a'], integres: [integres, 'm'] };
  for (const [k, [v, c]] of Object.entries(chiffres)) {
    const el = document.querySelector(`.r[data-k="${k}"]`);
    el.className = `r ${v ? c : 'zero'}`;
    el.querySelector('b').textContent = String(v);
  }
}

/**
 * La ligne d'alerte, toujours là et toujours de la même hauteur (un run qui bloque ne pousse pas la page) : calme sans blocage ; rouge avec le
 * plus ancien bloqué en entier (depuis quand, pourquoi, la commande pour reprendre) et les autres nommés à la suite, chacun cliquable.
 */
function alertes() {
  const bloques = tousRuns().filter((r) => r.statut === 'bloque').sort((a, b) => depuisBloque(a).localeCompare(depuisBloque(b)));
  const el = $('alertes');
  el.classList.toggle('rouge', bloques.length > 0);
  if (!bloques.length) {
    el.innerHTML = '<div class="calme"><span class="ic">✓</span><span class="tx">Aucun run bloqué</span><span class="cmd"></span></div>';
    return;
  }
  const [r, ...autres] = bloques;
  const suite = autres.length ? ` <span class="autres">· et ${autres.length} autre${autres.length > 1 ? 's' : ''} : ${autres.map((x) =>
    `<span class="puce" data-run="${esc(cleRun(x))}" role="button" tabindex="0">${esc(etiquetteRun(x))}</span>`).join(', ')}</span>` : '';
  el.innerHTML = `<div class="alerte" data-run="${esc(cleRun(r))}" role="button" tabindex="0"><span class="ic">BLOQUÉ</span>`
    + `<span class="tx"><b>${esc(etiquetteRun(r))}</b> sur ${esc(r.machine)}, <b>depuis ${duree(minutes(depuisBloque(r)))}</b> — ${esc(r.raison)}${suite}</span>`
    + `<span class="cmd">${esc(r.reprendre ?? '')}</span></div>`;
}

/** La carte des routes (600 px et plus). Appareils et traînées sont gardés d'une vue à l'autre : un changement d'étape les fait glisser. */
function carte() {
  const fig = $('fig'), svg = $('carte'), largeur = fig.clientWidth;
  if (!largeur) return;
  const c = disposerCarte(vue.machines, largeur, mesurer, Date.now(), memoire), C = (n) => css(n), petit = largeur < 760;
  svg.setAttribute('viewBox', `0 0 ${largeur} ${c.hauteur}`);
  svg.setAttribute('height', String(c.hauteur));
  let fond = svg.querySelector('#fond'), trainees = svg.querySelector('#trainees'), avions = svg.querySelector('#avions');
  if (!fond) {
    [fond, trainees, avions] = ['fond', 'trainees', 'avions'].map((id) => { const g = document.createElementNS(NS, 'g'); g.id = id; return g; });
    svg.append(fond, trainees, avions);
  }
  let o = '';
  for (let r = 1; r <= 4; r++) o += `<circle cx="${largeur / 2}" cy="${c.hauteur * 1.9}" r="${c.hauteur * 0.5 * r}" fill="none" stroke="${C('--edge')}" stroke-dasharray="2 7"/>`;
  c.colonnes.forEach((col, i) => {
    const y = 26 + c.libelles.lignes[i] * 18;
    o += `<line x1="${col.x}" y1="${c.haut}" x2="${col.x}" y2="${c.hauteur - 10}" stroke="${C('--edge')}"/>`;
    o += `<text class="lib-col" data-etiquette x="${col.x}" y="${y}" text-anchor="middle" fill="${C(col.nom === 'Intégré' ? '--mag' : '--dim')}" font-size="${petit ? 11 : 13}">${esc(col.nom)}</text>`;
  });
  for (const r of c.routes) o += route(r, vue.machines.find((m) => m.nom === r.nom), c, C);
  fond.innerHTML = o;
  appareils(avions, trainees, c, C);
}

function route(r, m, c, C) {
  const x0 = r.balises[0]?.x ?? c.gauche, x1 = r.balises.at(-1)?.x ?? c.largeur - 40, place = c.gauche - 24, panne = panneDe(m);
  let o = `<text class="nom-machine" data-etiquette x="14" y="${r.y - 4}" fill="${C(panne ? '--amber' : '--green')}" font-size="16" font-weight="700">${esc(couper(m.nom, place, 16))}</text>`;
  const detail = [m.lire, m.creneaux ? `${m.creneaux} créneau${m.creneaux > 1 ? 'x' : ''}` : '', m.erreur && m.lu ? `dernière lecture ${hhmmss(m.lu)}` : ''].filter(Boolean).join(' · ');
  o += `<text x="14" y="${r.y + 14}" fill="${C('--dim')}" font-size="12">${esc(couper(m.libelle || detail, place, 12))}</text>`;
  if (m.libelle) o += `<text x="14" y="${r.y + 30}" fill="${C('--dim')}" font-size="11">${esc(couper(detail, place, 11))}</text>`;
  if (m.enLecture || (m.erreur && !m.runs.length)) {
    o += `<line x1="${x0}" y1="${r.y}" x2="${x1}" y2="${r.y}" stroke="${C(m.erreur ? '--amber' : '--edge')}" stroke-width="2" stroke-dasharray="6 6"/>`;
    const t = panne || 'lecture…';
    return `${o}<text class="etat-route" data-etiquette x="${x0}" y="${r.y + 16}" fill="${C(m.erreur ? '--amber' : '--dim')}" font-size="12">${esc(couper(t, x1 - x0, 12))}</text>`;
  }
  o += `<line x1="${x0}" y1="${r.y}" x2="${x1}" y2="${r.y}" stroke="${C(panne ? '--amber' : '--mag')}" stroke-opacity=".45" stroke-width="2"${panne ? ' stroke-dasharray="6 6"' : ''}/>`;
  for (const b of r.balises) o += `<path d="M${b.x} ${r.y - 6}l6 6-6 6-6-6z" fill="#05080d" stroke="${C(b.nom === 'Intégré' ? '--mag' : '--cyan')}" stroke-width="1.5"/>`;
  // sous la route, dans sa marge : jamais sur une rangée d'appareil ni sur une étiquette
  if (panne) o += `<text class="etat-route" data-etiquette x="${x0}" y="${r.y + 16}" fill="${C('--amber')}" font-size="11">${esc(couper(panne, x1 - x0, 11))}</text>`;
  return o;
}

/** Un texte coupé (…) pour tenir dans `max` px. */
const couper = (t, max, taille) => couperTexte(t, max, (x) => mesurer(x, taille));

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
    const r = a.run, col = C(COULEUR[r.statut]), e = a.etiquette, tx = (a.gauche ? e.fin : e.debut) - a.x, ancre = a.gauche ? 'end' : 'start';
    // la traînée part de la balise Lancé et s'allonge avec l'appareil (sa largeur glisse en même temps que lui)
    const { g: t } = garde(trainees, a.id, 'trainee', gardes);
    if (!t.firstChild) t.innerHTML = '<rect x="0" y="-1.5" height="3" rx="1.5" fill-opacity=".5"/>';
    t.firstChild.setAttribute('fill', col);
    const { g, neuf } = garde(avions, a.id, 'appareil', gardes);
    if (neuf) { g.setAttribute('tabindex', '0'); g.setAttribute('role', 'button'); t.firstChild.style.transition = 'none'; t.style.transition = 'none'; neufs.push(g, t, t.firstChild); }
    // arrivé à Intégré sous nos yeux : l'éclair part quand l'appareil y arrive, pas pendant le trajet
    if (a.eclair && !neuf && statutsVus.has(a.id) && statutsVus.get(a.id) !== 'fini') {
      g.classList.add('arrive');
      setTimeout(() => g.classList.remove('arrive'), TRAJET_MS + 1_200);
    }
    g.setAttribute('aria-label', `${etiquetteRun(r)} : ${a.eclair ? 'intégré' : r.etape}, ${r.statut !== 'vol' ? r.raison : a.vuA ? `vu à ${hhmm(a.vuA)}` : 'en vol'}`);
    g.classList.toggle('choisi', a.id === suiviId);
    // le contenu n'est réécrit que s'il change : choisir un run, ou relire la même vue, n'interrompt ni trajet ni éclair
    const sig = JSON.stringify([r.statut, a.eclair, col, tx, ancre, e.titre, e.suite, e.complet]);
    // une ligne au-dessus de l'appareil, comme la maquette v2 (jamais sur sa traînée) : le lot, puis l'étape et le temps (ou le blocage) ;
    // coupée par la disposition quand un appareil voisin est sur son chemin, elle dit alors son texte entier au survol (title)
    const texte = `${e.coupee ? `<title>${esc(e.complet)}</title>` : ''}<text x="${tx}" y="-9" text-anchor="${ancre}" font-size="13"><tspan fill="${a.eclair ? col : C('--ink')}">${esc(e.titre)}</tspan>`
      + `<tspan class="mono" fill="${col}" font-size="12"${r.statut === 'bloque' ? ' font-weight="700"' : ''}>${esc(e.suite)}</tspan></text>`;
    if (g.dataset.sig !== sig) {
      g.dataset.sig = sig;
      g.innerHTML = (r.statut === 'bloque' ? `<circle r="20" fill="${col}" fill-opacity=".15" stroke="${col}" stroke-width="1.5"/>` : '')
        + (a.eclair ? `<g class="anneaux"><circle r="16" fill="none" stroke="${col}" stroke-width="2.5"/><circle r="30" fill="none" stroke="${col}" stroke-width="1.5" stroke-opacity=".5"/></g>`
          + `<circle class="eclat" r="16" fill="none" stroke="${col}" stroke-width="3"/>` : '')
        + `<path d="M10 0L-7 -7L-3 0L-7 7Z" fill="${col}"/><circle class="halo" r="13" fill="none" stroke="${col}" stroke-opacity=".4"/>`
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
 * Téléphone : une carte par machine, sa route en rangée de balises, un run par ligne. Chaque ligne a une hauteur fixe et la carte d'une machine
 * réserve ses lignes comme la route réserve ses rangées (créneaux, 5 par défaut, jamais moins que le plus haut compte vu) : rien ne saute.
 */
const lignesVues = new Map();
function cartesEtroites() {
  const suivi = runSuivi(), suiviId = suivi && cleRun(suivi);
  $('cartes-etroites').innerHTML = vue.machines.map((m) => {
    const vues = new Set(m.runs.flatMap((r) => r.etapes.map((e) => e.nom))); // dans l'ordre des colonnes de la carte (Maquette avant Session)
    const balises = m.runs.length ? ordreColonnes([COLONNES_CADENCE, ...m.runs.map((r) => r.etapes.map((e) => e.nom))]).filter((b) => vues.has(b)) : ['Lancé', 'Session', 'Porte', 'Intégré'];
    const n = Math.max(m.creneaux ?? RANGEES_DEFAUT, lignesVues.get(m.nom) ?? 0, m.runs.length);
    lignesVues.set(m.nom, n);
    const panne = panneDe(m);
    const detail = panne ? `${panne}${m.erreur && m.lu ? ` · dernière lecture ${hhmmss(m.lu)}` : ''}` : [m.libelle, m.lire].filter(Boolean).join(' · ');
    const corps = m.enLecture ? '<p class="libre">lecture…</p>'
      : m.runs.length ? `<ul class="lignes-runs">${m.runs.map((r) => ligneRun(r, suiviId, perimeDepuis(m))).join('')}</ul>` : '<p class="libre">libre · aucun run</p>';
    return `<div class="machine${panne ? ' panne-m' : ''}"><div class="mt"><b>${esc(m.nom)}</b><span class="md" title="${esc(detail)}">${esc(detail)}</span></div>`
      + `<div class="balises">${balises.map((b) => `<span class="balise${b === 'Intégré' ? ' integ' : ''}" title="${esc(b)}">${esc(b)}</span>`).join('')}</div>`
      + `<div class="corps" style="--lignes:${n}">${corps}</div></div>`;
  }).join('');
}

function ligneRun(r, suiviId, vuA) {
  const sans = r.statut === 'fini' && !r.integre; // fini sans intégration : ni éclair ni magenta, réservés à l'intégration (revue L1126)
  const av = sans ? '✓' : { vol: '✈', attend: '✈', bloque: '⛔', fini: '⚡' }[r.statut];
  const etat = r.statut === 'vol' ? sousEtiquette(r, Date.now(), vuA) : `${r.etape.toLowerCase()} · ${r.statut === 'bloque' ? `BLOQUÉ ${duree(minutes(depuisBloque(r)))} · ` : ''}${r.raison}`;
  return `<li class="lr ${r.statut}${sans ? ' sans' : ''}${cleRun(r) === suiviId ? ' choisi' : ''}" data-run="${esc(cleRun(r))}" role="button" tabindex="0"><span class="av" aria-hidden="true">${av}</span>`
    + `<span class="n" data-etiquette title="${esc(etiquetteRun(r))}">${esc(etiquetteRun(r))}</span><span class="d" data-etiquette>${esc(hhmm(r.debut))}</span>`
    + `<span class="e" data-etiquette title="${esc(etat)}">${esc(etat)}</span></li>`;
}

/**
 * « À bord » : toujours là, toujours de la même hauteur (en-tête sur une ligne, chaîne sur une rangée qui défile si elle déborde, journal de
 * cinq lignes) ; sans run, il explique la salle vide à la place de la chaîne.
 */
function aBord() {
  const r = runSuivi();
  $('vide').hidden = !!r;
  $('bord').classList.toggle('sans-run', !r);
  if (!r) {
    $('bord-nom').textContent = '—';
    $('bord-meta').textContent = '';
    $('chaine').innerHTML = '';
    $('bord-journal').innerHTML = '';
    return;
  }
  $('bord-nom').textContent = etiquetteRun(r);
  const vuA = vuADe(r);
  $('bord-meta').textContent = [vuA ? `${r.machine} (vu à ${hhmm(vuA)})` : r.machine, r.modele, typeof r.cout === 'number' ? `${r.cout.toFixed(2).replace('.', ',')} $` : '', `lancé à ${hhmm(r.debut).replace(':', ' h ')}`]
    .filter(Boolean).join(' · ');
  const chaine = $('chaine');
  chaine.innerHTML = r.etapes.map((e) => {
    const [c, quoi] = ETAPES[e.nom] ?? ['--dim', e.source ? 'déclarée par une source' : ''];
    let ss = 'en attente';
    if (e.etat === 'fait') ss = `✓ ${e.debut ? hhmm(e.debut) : ''}${e.debut && e.fin ? ` → ${hhmm(e.fin)}` : ''}`;
    if (e.etat === 'actif') ss = `● depuis ${e.debut ? `${hhmm(e.debut)}${vuA ? '' : ` (${duree(minutes(e.debut))})`}` : hhmm(r.debut)}`; // pas de durée qui court sur un run qu'on ne voit plus
    if (e.etat === 'rouge') ss = `✕ ${r.raison}`;
    return `<div class="st ${e.etat}" style="--c:var(${c})"><b title="${esc(e.nom)}">${esc(e.nom)}</b><i>${esc(quoi)}</i><div class="pb"><span></span></div>`
      + `<span class="ss" title="${esc(ss)}">${esc(ss)}</span></div>`;
  }).join('');
  // une chaîne qui déborde montre l'étape en cours et celle d'avant, entières
  const ici = chaine.querySelector('.st.actif, .st.rouge'), depuis = ici?.previousElementSibling ?? ici;
  chaine.scrollLeft = depuis && chaine.scrollWidth > chaine.clientWidth ? depuis.offsetLeft - chaine.offsetLeft : 0;
  const id = cleRun(r), evs = vue.evenements.filter((e) => cleEv(e) === id).slice(0, 5);
  $('bord-journal').innerHTML = evs.map((e) => `<li><span class="t">${hhmmss(e.heure)}</span><span class="k ${esc(e.type)}">${esc(TYPES[e.type] ?? e.type)}</span>`
    + `<span class="x" title="${esc(e.texte)}">${esc(e.texte)}</span></li>`).join('') || '<li><span class="t"></span><span class="x dim">aucun événement daté</span></li>';
}

function fil() {
  const evs = vue.evenements.slice(0, 40);
  $('fil').innerHTML = evs.length ? evs.map((e) => {
    const neuf = evVus && !evVus.has(cle(e));
    return `<li class="${neuf ? 'neuf' : ''}${e.panne ? ' panne' : ''}"${e.run ? ` data-run="${esc(cleEv(e))}"` : ''}><span class="t">${hhmm(e.heure)}</span>`
      + `<span class="k ${esc(e.type)}">${esc(TYPES[e.type] ?? e.type)}</span><span class="x">${esc(e.lot)} ${esc(e.texte)}`
      + `${e.machine ? ` <span class="m">· ${esc(e.machine)}</span>` : ''}</span></li>`;
  }).join('') : '<li class="vide-fil">Aucun événement dans les dernières 24 h.</li>';
  evVus = new Set(vue.evenements.map(cle));
}

function echelle() {
  const max = Math.max(1, ...vue.projets.map((p) => p.commits30 ?? 0)), runs = tousRuns();
  $('echelle').innerHTML = vue.projets.map((p) => {
    const enVol = runs.filter((r) => r.projet === p.nom && r.statut !== 'fini');
    const pire = enVol.sort((a, b) => PIRE[b.statut] - PIRE[a.statut])[0];
    const marque = pire ? `<span class="vol" style="color:var(${COULEUR[pire.statut]})">✈ ${enVol.length}</span>`
      : p.integresAujourdhui ? `<span class="vol" style="color:var(--mag)">✓ ${p.integresAujourdhui}</span>` : '<span class="vol"></span>';
    return `<div class="bar"><span class="rg">${p.rang}</span><span class="n">${esc(p.nom)}</span><span class="track"><span class="fill" style="width:${((p.commits30 ?? 0) / max * 100).toFixed(1)}%">`
      + `</span></span><span class="v">${p.commits30 ?? '—'}</span>${marque}</div>`;
  }).join('') || '<p class="dim">Aucun projet dans ce dossier.</p>';
}

function rendre() {
  if (!vue) return;
  const t0 = performance.now();
  $('panne').hidden = !vue.erreur;
  if (vue.erreur) $('panne-texte').textContent = vue.erreur;
  for (const id of ['carte-bloc', 'alertes', 'bord']) $(id).hidden = !!vue.erreur;
  enTete(); alertes();
  carte(); cartesEtroites(); aBord(); fil(); echelle();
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
    lignes: document.querySelectorAll('.lr').length, bloques: new Set([...document.querySelectorAll('#alertes [data-run]')].map((el) => el.dataset.run)).size,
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
window.salleEtat = () => ({ vues: vuesRecues, rendreMs: dureeRendu, rangs: memoire.rangs.size, statuts: statutsVus.size, evVus: evVus?.size ?? 0,
  noeuds: document.getElementsByTagName('*').length });

document.addEventListener('click', (ev) => { const el = ev.target.closest('[data-run]'); if (el) choisir(el.dataset.run); });
document.addEventListener('keydown', (ev) => { const el = ev.target.closest?.('[data-run]'); if (el && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); choisir(el.dataset.run); } });
new ResizeObserver(() => { if (vue) carte(); }).observe($('fig')); // avant la première vue, rien à dessiner
if (!UNE_FOIS) setInterval(rendre, 60_000); // les durées (« depuis 12 min ») ; aucune position ne change sans vue neuve

/** ?une-fois (captures, mesure) : une seule lecture de /vue, sans flux ouvert ; sinon le flux en direct. */
function brancher() {
  if (UNE_FOIS) { fetch('vue').then((r) => r.json()).then((v) => { vue = v; rendre(); }); return; }
  const flux = new EventSource('flux');
  flux.onmessage = (m) => { $('connexion').hidden = true; vue = JSON.parse(m.data); vuesRecues++; rendre(); };
  flux.onerror = () => { $('connexion').hidden = false; $('connexion').textContent = 'Connexion au serveur perdue (cadence salle arrêté ?) : nouvel essai en cours…'; };
}
document.fonts.load('13px B612').finally(() => { document.fonts.load('12px "B612 Mono"').finally(brancher); });
