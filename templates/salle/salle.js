// La page de la salle des machines (L1126). Elle reçoit la vue du serveur de `cadence salle` (flux /flux) et ne bouge que quand la vue change :
// un appareil glisse vers la balise de sa nouvelle étape, un éclair marque une intégration, une ligne neuve entre dans le fil. Rien d'autre ne bouge.
import { boitesEtiquettes, depuisBloque, disposerCarte, etiquetteRun, recouvre, sousEtiquette, texteEclair } from './disposition.mjs';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const PARAMS = new URLSearchParams(location.search), MESURE = PARAMS.has('mesure'), UNE_FOIS = MESURE || PARAMS.has('une-fois');
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
const hhmmss = (iso) => new Date(iso).toTimeString().slice(0, 8);
const minutes = (iso) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
const duree = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`);
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const COULEUR = { vol: '--green', attend: '--amber', bloque: '--red', fini: '--mag' };
const PIRE = { bloque: 3, attend: 2, vol: 1 };
const TYPES = { lance: 'lancé', integration: 'intégration', integre: 'intégré', bloque: 'bloqué', etape: 'étape', question: 'question' };
const ETAPES = {
  Lancé: ['--cyan', 'worktree, brief du lot'], Maquette: ['--amber', 'maquette posée à l’humain'], Session: ['--green', 'lit, code, lance les tests ciblés'],
  Porte: ['--ink', 'build et tests de cadence.yaml'], Revue: ['--ink', 'relecture du diff, verdict'], Intégré: ['--mag', 'rebasé, poussé sur la cible'],
  QA: ['--ink', 'QA après livraison'],
};

const canvas = document.createElement('canvas').getContext('2d');
const mesurer = (t, taille = 13) => { canvas.font = `${taille}px B612, sans-serif`; return canvas.measureText(t).width; };

let vue = null, choisi = null, evVus = null, eclairsVus = null, dernierEv = '';
const cle = (e) => `${e.heure}|${e.type}|${e.machine}|${e.lot}|${e.texte}`;
const tousRuns = () => (vue?.machines ?? []).flatMap((m) => m.runs);

function choisir(id) {
  choisi = id;
  rendre();
  if (!MESURE) $('bord').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
}

/** Le run suivi par « À bord » : celui qu'on a choisi, sinon le premier bloqué, sinon le premier en vol, sinon le plus récent. */
function runSuivi() {
  const runs = tousRuns();
  return runs.find((r) => r.id === choisi) ?? runs.find((r) => r.statut === 'bloque') ?? runs.find((r) => r.statut !== 'fini') ?? runs[0];
}

function enTete() {
  const runs = tousRuns(), n = (s) => runs.filter((r) => r.statut === s).length;
  const integres = vue.projets.reduce((t, p) => t + p.integresAujourdhui, 0);
  const lecture = vue.machines.filter((m) => m.enLecture).length, injoignables = vue.machines.filter((m) => m.erreur).length;
  const dernier = vue.evenements[0], neuf = dernier && cle(dernier) !== dernierEv && dernierEv !== '';
  if (dernier) dernierEv = cle(dernier);
  const parts = [`${vue.machines.length} machine${vue.machines.length > 1 ? 's' : ''}`, `${vue.projets.length} projet${vue.projets.length > 1 ? 's' : ''}`];
  if (injoignables) parts.push(`${injoignables} injoignable${injoignables > 1 ? 's' : ''}`);
  if (lecture) parts.push(`lecture de ${vue.machines.filter((m) => m.enLecture).map((m) => m.nom).join(', ')}…`);
  parts.push(dernier ? `dernier événement ${hhmmss(dernier.heure)}` : 'aucun événement aujourd’hui');
  $('sous-titre').innerHTML = `<span class="pouls${neuf ? ' bat' : ''}"></span>${esc(parts.join(' · '))}`;
  const chiffres = { vol: [n('vol'), ''], bloque: [n('bloque'), 'rouge'], attend: [n('attend'), 'a'], integres: [integres, 'm'] };
  for (const [k, [v, c]] of Object.entries(chiffres)) {
    const el = document.querySelector(`.r[data-k="${k}"]`);
    el.className = `r ${v ? c : 'zero'}`;
    el.querySelector('b').textContent = String(v);
  }
}

function alertes() {
  const bloques = tousRuns().filter((r) => r.statut === 'bloque').sort((a, b) => depuisBloque(a).localeCompare(depuisBloque(b)));
  $('alertes').innerHTML = bloques.map((r) => `<div class="alerte" data-run="${esc(r.id)}" role="button" tabindex="0"><span class="ic">BLOQUÉ</span>`
    + `<span class="tx"><b>${esc(etiquetteRun(r))}</b> sur ${esc(r.machine)}, <b>depuis ${duree(minutes(depuisBloque(r)))}</b> — ${esc(r.raison)}</span>`
    + `<span class="cmd">${esc(r.reprendre ?? '')}</span></div>`).join('');
}

/** La carte des routes (600 px et plus). Les appareils sont gardés d'une vue à l'autre : un changement d'étape les fait glisser. */
function carte() {
  const fig = $('fig'), svg = $('carte'), largeur = fig.clientWidth;
  if (!largeur) return;
  const c = disposerCarte(vue.machines, largeur, mesurer), C = (n) => css(n), petit = largeur < 760;
  svg.setAttribute('viewBox', `0 0 ${largeur} ${c.hauteur}`);
  svg.setAttribute('height', String(c.hauteur));
  let fond = svg.querySelector('#fond'), avions = svg.querySelector('#avions');
  if (!fond) { fond = document.createElementNS(NS, 'g'); fond.id = 'fond'; avions = document.createElementNS(NS, 'g'); avions.id = 'avions'; svg.append(fond, avions); }
  let o = '';
  for (let r = 1; r <= 4; r++) o += `<circle cx="${largeur / 2}" cy="${c.hauteur * 1.9}" r="${c.hauteur * 0.5 * r}" fill="none" stroke="${C('--edge')}" stroke-dasharray="2 7"/>`;
  c.colonnes.forEach((col, i) => {
    const y = 26 + c.libelles.lignes[i] * 18;
    o += `<line x1="${col.x}" y1="${26 + c.libelles.n * 18}" x2="${col.x}" y2="${c.hauteur - 10}" stroke="${C('--edge')}"/>`;
    o += `<text class="lib-col" data-etiquette x="${col.x}" y="${y}" text-anchor="middle" fill="${C(col.nom === 'Intégré' ? '--mag' : '--dim')}" font-size="${petit ? 11 : 13}">${esc(col.nom)}</text>`;
  });
  for (const r of c.routes) o += route(r, vue.machines.find((m) => m.nom === r.nom), c, C);
  for (const e of c.eclairs) o += eclair(e, C);
  fond.innerHTML = o;
  appareils(avions, c, C);
}

function route(r, m, c, C) {
  const x0 = r.balises[0]?.x ?? c.gauche, x1 = r.balises.at(-1)?.x ?? c.largeur - 40;
  let o = `<text class="nom-machine" data-etiquette x="14" y="${r.y - 4}" fill="${C(m.erreur ? '--amber' : '--green')}" font-size="16" font-weight="700">${esc(m.nom)}</text>`;
  const detail = [m.lire, m.creneaux ? `${m.creneaux} créneau${m.creneaux > 1 ? 'x' : ''}` : '', m.erreur && m.lu ? `dernière lecture ${hhmmss(m.lu)}` : ''].filter(Boolean).join(' · ');
  o += `<text x="14" y="${r.y + 14}" fill="${C('--dim')}" font-size="12">${esc(m.libelle ? `${m.libelle}` : detail)}</text>`;
  if (m.libelle) o += `<text x="14" y="${r.y + 30}" fill="${C('--dim')}" font-size="11">${esc(detail)}</text>`;
  if (m.enLecture || (m.erreur && !m.runs.length)) {
    o += `<line x1="${x0}" y1="${r.y}" x2="${x1}" y2="${r.y}" stroke="${C(m.erreur ? '--amber' : '--edge')}" stroke-width="2" stroke-dasharray="6 6"/>`;
    const t = m.erreur ? `injoignable : ${m.erreur}` : 'lecture…';
    return `${o}<text class="etat-route" data-etiquette x="${x0}" y="${r.y + 22}" fill="${C(m.erreur ? '--amber' : '--dim')}" font-size="12">${esc(couper(t, x1 - x0, 12))}</text>`;
  }
  o += `<line x1="${x0}" y1="${r.y}" x2="${x1}" y2="${r.y}" stroke="${C(m.erreur ? '--amber' : '--mag')}" stroke-opacity=".45" stroke-width="2"${m.erreur ? ' stroke-dasharray="6 6"' : ''}/>`;
  for (const b of r.balises) o += `<path d="M${b.x} ${r.y - 6}l6 6-6 6-6-6z" fill="#05080d" stroke="${C(b.nom === 'Intégré' ? '--mag' : '--cyan')}" stroke-width="1.5"/>`;
  if (m.erreur) o += `<text class="etat-route" data-etiquette x="${x0}" y="${r.y - 26}" fill="${C('--amber')}" font-size="12">${esc(couper(`injoignable : ${m.erreur}`, x1 - x0, 12))}</text>`;
  return o;
}

/** Un texte coupé (…) pour tenir dans `max` px. */
function couper(t, max, taille) {
  if (mesurer(t, taille) <= max) return t;
  let s = t;
  while (s.length > 1 && mesurer(`${s}…`, taille) > max) s = s.slice(0, -1);
  return `${s}…`;
}

function eclair(e, C) {
  const neuf = eclairsVus && !eclairsVus.has(e.id), M = C('--mag');
  const tx = e.gauche ? e.x - 18 : e.x + 18, ancre = e.gauche ? 'end' : 'start';
  return `<g class="${neuf ? 'eclair-neuf' : ''}"><circle cx="${e.x}" cy="${e.y}" r="16" fill="none" stroke="${M}" stroke-width="2.5"/>`
    + `<circle cx="${e.x}" cy="${e.y}" r="30" fill="none" stroke="${M}" stroke-width="1.5" stroke-opacity=".5"/></g>`
    + `<text class="lib-eclair" data-etiquette x="${tx}" y="${e.yEtiquette + 4}" text-anchor="${ancre}" fill="${M}" font-size="12">${esc(texteEclair(e.run))}</text>`;
}

function appareils(avions, c, C) {
  const gardes = new Set();
  for (const a of c.appareils) {
    gardes.add(a.id);
    let g = avions.querySelector(`[data-run="${CSS.escape(a.id)}"]`);
    const neuf = !g;
    if (neuf) {
      g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'appareil'); g.dataset.run = a.id; g.setAttribute('tabindex', '0'); g.setAttribute('role', 'button');
      g.style.transition = 'none';
      avions.append(g);
    }
    const r = a.run, col = C(COULEUR[r.statut]), tx = a.gauche ? -18 : 18, ancre = a.gauche ? 'end' : 'start';
    g.setAttribute('aria-label', `${etiquetteRun(r)} : ${r.etape}, ${r.statut === 'vol' ? 'en vol' : r.raison}`);
    g.classList.toggle('choisi', r.id === runSuivi()?.id);
    g.innerHTML = `<line class="trainee" x1="${a.depart - a.x}" y1="0" x2="0" y2="0" stroke="${col}" stroke-width="3" stroke-opacity=".5"/>`
      + (r.statut === 'bloque' ? `<circle r="20" fill="${col}" fill-opacity=".15" stroke="${col}" stroke-width="1.5"/>` : '')
      + `<path d="M10 0L-7 -7L-3 0L-7 7Z" fill="${col}"/><circle class="halo" r="13" fill="none" stroke="${col}" stroke-opacity=".4"/>`
      + `<g class="etiquette" data-etiquette><text x="${tx}" y="-6" text-anchor="${ancre}" fill="${C('--ink')}" font-size="13">${esc(etiquetteRun(r))}</text>`
      + `<text class="mono" x="${tx}" y="10" text-anchor="${ancre}" fill="${col}" font-size="12"${r.statut === 'bloque' ? ' font-weight="700"' : ''}>`
      + `${esc(sousEtiquette(r))}</text></g>`;
    g.style.transform = `translate(${a.x}px, ${a.y}px)`;
    if (neuf) { g.getBoundingClientRect(); g.style.transition = ''; }
  }
  for (const g of [...avions.children]) if (!gardes.has(g.dataset.run)) g.remove();
  if (MESURE) avions.dataset.boites = JSON.stringify(boitesEtiquettes(c));
}

/** Téléphone : une carte par machine, sa route en rangée de balises, un run par ligne. */
function cartesEtroites() {
  $('cartes-etroites').innerHTML = vue.machines.map((m) => {
    const balises = (m.runs.length ? [...new Set(m.runs.flatMap((r) => r.etapes.map((e) => e.nom)))] : ['Lancé', 'Session', 'Porte', 'Intégré']);
    const detail = [m.libelle, m.lire, m.erreur && m.lu ? `dernière lecture ${hhmmss(m.lu)}` : ''].filter(Boolean).join(' · ');
    let corps;
    if (m.enLecture) corps = '<p class="libre">lecture…</p>';
    else corps = (m.erreur ? `<p class="err-m">injoignable : ${esc(m.erreur)}</p>` : '')
      + (m.runs.length ? `<ul class="lignes-runs">${m.runs.map(ligneRun).join('')}</ul>` : '<p class="libre">libre · aucun run</p>');
    return `<div class="machine${m.erreur ? ' panne-m' : ''}"><div class="mt"><b>${esc(m.nom)}</b><span class="md">${esc(detail)}</span></div>`
      + `<div class="balises">${balises.map((b) => `<span class="balise${b === 'Intégré' ? ' integ' : ''}" title="${esc(b)}">${esc(b)}</span>`).join('')}</div>${corps}</div>`;
  }).join('');
}

function ligneRun(r) {
  const sans = r.statut === 'fini' && !r.integre; // fini sans intégration : ni éclair ni magenta, réservés à l'intégration (revue L1126)
  const av = sans ? '✓' : { vol: '✈', attend: '✈', bloque: '⛔', fini: '⚡' }[r.statut];
  const d = duree(minutes(r.etapes.find((e) => e.nom === r.etape)?.debut ?? r.debut));
  const etat = r.statut === 'vol' ? `${r.etape.toLowerCase()} · ${d}` : `${r.etape.toLowerCase()} · ${r.statut === 'bloque' ? `BLOQUÉ ${duree(minutes(depuisBloque(r)))} · ` : ''}${r.raison}`;
  return `<li class="lr ${r.statut}${sans ? ' sans' : ''}${r.id === runSuivi()?.id ? ' choisi' : ''}" data-run="${esc(r.id)}" role="button" tabindex="0"><span class="av" aria-hidden="true">${av}</span>`
    + `<span class="n" data-etiquette>${esc(etiquetteRun(r))}</span><span class="d" data-etiquette>${esc(hhmm(r.debut))}</span>`
    + `<span class="e" data-etiquette>${esc(etat)}</span></li>`;
}

function aBord() {
  const r = runSuivi();
  $('bord').hidden = !r;
  if (!r) return;
  $('bord-nom').textContent = etiquetteRun(r);
  $('bord-meta').textContent = [r.machine, r.modele, typeof r.cout === 'number' ? `${r.cout.toFixed(2).replace('.', ',')} $` : '', `lancé à ${hhmm(r.debut).replace(':', ' h ')}`]
    .filter(Boolean).join(' · ');
  $('chaine').style.setProperty('--n', String(r.etapes.length));
  $('chaine').innerHTML = r.etapes.map((e) => {
    const [c, quoi] = ETAPES[e.nom] ?? ['--dim', e.source ? 'déclarée par une source' : ''];
    let ss = 'en attente';
    if (e.etat === 'fait') ss = `✓ ${e.debut ? hhmm(e.debut) : ''}${e.debut && e.fin ? ` → ${hhmm(e.fin)}` : ''}`;
    if (e.etat === 'actif') ss = `● depuis ${e.debut ? `${hhmm(e.debut)} (${duree(minutes(e.debut))})` : hhmm(r.debut)}`;
    if (e.etat === 'rouge') ss = `✕ ${r.raison}`;
    return `<div class="st ${e.etat}" style="--c:var(${c})"><b>${esc(e.nom)}</b><i>${esc(quoi)}</i><div class="pb"><span></span></div><span class="ss">${esc(ss)}</span></div>`;
  }).join('');
  const evs = vue.evenements.filter((e) => e.run === r.id).slice(0, 8);
  $('bord-journal').innerHTML = evs.map((e) => `<li><span class="t">${hhmmss(e.heure)}</span><span class="k ${esc(e.type)}">${esc(TYPES[e.type] ?? e.type)}</span>`
    + `<span class="x">${esc(e.texte)}</span></li>`).join('') || '<li><span class="t"></span><span class="x dim">aucun événement daté</span></li>';
}

function fil() {
  const evs = vue.evenements.slice(0, 40);
  $('fil').innerHTML = evs.length ? evs.map((e) => {
    const neuf = evVus && !evVus.has(cle(e));
    return `<li class="${neuf ? 'neuf' : ''}"${e.run ? ` data-run="${esc(e.run)}"` : ''}><span class="t">${hhmm(e.heure)}</span>`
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
  $('panne').hidden = !vue.erreur;
  if (vue.erreur) $('panne-texte').textContent = vue.erreur;
  for (const id of ['carte-bloc', 'alertes']) $(id).hidden = !!vue.erreur;
  enTete(); alertes();
  const lu = vue.machines.filter((m) => !m.enLecture);
  $('vide').hidden = !!vue.erreur || !lu.length || lu.some((m) => m.runs.length > 0 || m.erreur);
  carte(); cartesEtroites(); aBord(); fil(); echelle();
  eclairsVus = new Set([...(eclairsVus ?? []), ...tousRuns().filter((r) => r.statut === 'fini').map((r) => r.id)]);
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
  $('mesure').textContent = JSON.stringify({ largeur: innerWidth, etiquettes: visibles.length, chevauchements,
    defilement: document.documentElement.scrollWidth > innerWidth, appareils: document.querySelectorAll('#avions .appareil').length,
    lignes: document.querySelectorAll('.lr').length, bloques: document.querySelectorAll('.alerte').length, police: document.fonts.check('13px B612') });
}

document.addEventListener('click', (ev) => { const el = ev.target.closest('[data-run]'); if (el) choisir(el.dataset.run); });
document.addEventListener('keydown', (ev) => { const el = ev.target.closest?.('[data-run]'); if (el && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); choisir(el.dataset.run); } });
new ResizeObserver(() => { if (vue) carte(); }).observe($('fig')); // avant la première vue, rien à dessiner
if (!UNE_FOIS) setInterval(rendre, 60_000); // les durées (« depuis 12 min ») ; aucune position ne change sans vue neuve

/** ?une-fois (captures, mesure) : une seule lecture de /vue, sans flux ouvert ; sinon le flux en direct. */
function brancher() {
  if (UNE_FOIS) { fetch('vue').then((r) => r.json()).then((v) => { vue = v; rendre(); }); return; }
  const flux = new EventSource('flux');
  flux.onmessage = (m) => { $('connexion').hidden = true; vue = JSON.parse(m.data); rendre(); };
  flux.onerror = () => { $('connexion').hidden = false; $('connexion').textContent = 'Connexion au serveur perdue (cadence salle arrêté ?) : nouvel essai en cours…'; };
}
document.fonts.load('13px B612').finally(() => { document.fonts.load('12px "B612 Mono"').finally(brancher); });
