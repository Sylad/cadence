// L1349 : les zones de la page neuve, en HTML, d'après la vue du serveur (docs/salle.md, « The new page »). L'ordre du HTML est celui de la lecture, du
// clavier et du téléphone. Aucune valeur absente ne devient 0 : « – », « non mesuré », ou rien.
import { liste, riviere } from './cartes.mjs';
import { dit, duree, esc, heure, jour, NB, pluriel } from './textes.mjs';

const lien = (testid, ouvre, texte) => `<button type="button" class="lien" data-testid="${testid}" data-ouvre="${ouvre}">${texte}</button>`;

/** La connexion : en direct, ou coupée depuis l'heure du dernier message ; une page qui n'a encore rien reçu le dit. */
export function connexion(e) {
  const point = (c) => `<span class="pt" style="background:var(--${c})"></span>`;
  if (e.coupee) return `${point('rouge')}<span class="ro">Coupé depuis ${heure(e.coupee)}, ${e.recue ? 'dernières données affichées' : 'aucune donnée reçue'}</span>`;
  return e.recue ? `${point('vert')}En direct, ${jour(e.horloge)}` : 'Connexion en cours';
}
/** L'heure ; sans ses secondes quand le mouvement est arrêté ou réduit : elle ne change alors qu'à la minute. */
export const horloge = (e) => `${heure(e.horloge)}${e.secondes ? `<small>:${String(new Date(e.horloge).getSeconds()).padStart(2, '0')}</small>` : ''}`;

const PHRASE = { coince: ['ro', 'rouge'], arrete: ['j', 'jaune'], avance: ['', 'vert'] };
function etat(v, e) {
  const dite = v.erreur ? { etat: 'coince', titre: 'Rien de lisible', detail: 'cadence.yaml est en erreur' } : v.phrase;
  const [classe, point] = PHRASE[dite?.etat] ?? ['', ''], p = dite ?? { titre: 'Lecture en cours', detail: '' };
  return `<section class="etat" data-testid="etat"><div class="heure">${horloge(e)}</div><div class="conx" data-testid="connexion">${connexion(e)}</div>`
    + `<button type="button" id="mouv" data-testid="mouvement" aria-pressed="${e.arrete}">${e.arrete ? 'Relancer' : 'Arrêter'} le mouvement</button>`
    + `<div class="phrase" data-testid="phrase" aria-live="polite"><h2 class="${classe}">${point ? `<span class="pt" style="background:var(--${point})"></span>` : ''}${dit(p.titre)}</h2>${dit(p.detail)}</div></section>`;
}

/** La première lecture est faite : avant elle, ou sans configuration lisible, aucun nombre et aucun « rien ici », que personne n'a constaté. */
export const lueUneFois = (v) => !v.erreur && !!v.totaux && v.phrase?.etat !== 'lecture';

/** Le run d'un lot attend : son entrée dans « À regarder » est alors sa question (un run qui attend son quota n'y est pas). */
const attend = (v, l) => (v.machines ?? []).some((m) => m.runs?.some((r) => r.statut === 'attend' && r.projet === l.projet && r.lot === (l.lots?.[0] ?? l.lot)));
/** Une question se lit sur 5 lignes, le reste sur 3 : celle du complément, ou d'un lot ; sur une machine muette, le signe de sa carte ne la dit plus. */
const estQuestion = (x, v) => (x.projet ? (v.lots ?? []).some((l) => l.lot === x.sujet && l.projet === x.projet && (l.signe === 'question' || (l.signe === 'lu' && attend(v, l))))
  : x.sujet === 'Question');
export const entree = (x, v) => `<li><div class="sujet"><b class="${x.niveau === 'rouge' ? 'ro' : 'j'}">${dit(x.sujet)}</b>${x.projet ? `<span class="g coupe">${esc(x.projet)}</span>` : ''}</div>`
  + `<div class="texte${estQuestion(x, v) ? ' question' : ''}">${dit(x.texte)}</div></li>`;
function regarder(v) {
  const l = v.regarder ?? [], rien = lueUneFois(v) ? 'Rien à regarder' : 'À regarder', classe = l.some((x) => x.niveau === 'rouge') ? 'ro' : l.length ? 'j' : '';
  return `<section class="regarder" data-testid="regarder" aria-labelledby="t-regarder"><div class="tete"><h2 id="t-regarder" class="${classe}">${l.length ? `${l.length}${NB}à regarder` : rien}</h2>`
    + `<button type="button" class="lien" id="regplus" data-mesure data-testid="regarder-autres" data-ouvre="regarder" hidden></button></div>`
    + `<ul id="reg">${l.map((x) => entree(x, v)).join('')}</ul></section>`;
}

/** L'heure du relevé du complément quand sa lecture échoue : ses valeurs datent, la page le dit ; null quand il est à jour. */
export const relevePerime = (v) => (v.complement?.echec && v.complement.lu ? v.complement.lu : null);
function afaire(v) {
  const f = v.afaire ?? { n: null, lots: [] }, premier = f.lots[0], lue = relevePerime(v);
  const suite = f.n === null ? '<span class="g">non mesuré</span><br>' : f.n === 0 ? '<span class="g">rien en attente</span>' : '';
  const prochain = premier ? `<span class="g">Le prochain</span><br><b>${esc(premier.lot)}</b> <span class="g">${esc(premier.projet)}</span><br>` : '';
  return `<section class="afaire" data-testid="afaire" aria-labelledby="t-afaire"><h2 id="t-afaire">À faire</h2><div class="totl"><div class="tot" id="tf">${f.n ?? '–'}</div>`
    + `<div>${suite}${prochain}${lue && f.n !== null ? `<span class="g">à ${heure(lue)}</span><br>` : ''}${f.lots.length ? lien('afaire-ouvrir', 'file', 'Voir la file') : ''}</div></div></section>`;
}

const NIVEAU = { vert: 'v', jaune: 'j', rouge: 'ro' };
/** Les événements qui ont une phrase, le plus récent d'abord. */
export const phrases = (v) => (v.evenements ?? []).filter((x) => x.phrase);
/** La ligne telle que sa source l'a écrite : type, lot, machine, texte. */
export const ligneDOrigine = (x) => [x.type, x.lot, x.machine, x.texte].filter(Boolean).join(' ');
export const evenement = (x) => `<li data-bulle="${esc(ligneDOrigine(x))}"><span>${heure(x.heure)}</span><span class="${NIVEAU[x.phrase.niveau] ?? ''}">${dit(x.phrase.texte)}</span></li>`;
const evenements = (v) => `<section class="evenements" data-testid="evenements" aria-labelledby="t-evenements"><div class="tete"><h2 id="t-evenements">Derniers événements</h2>`
  + `${phrases(v).length ? lien('journal-ouvrir', 'journal', 'Journal complet') : ''}</div><ul class="ev">${phrases(v).slice(0, 24).map(evenement).join('')}</ul></section>`;

const titre = (classe, id, nom, sous) => `<div class="th ${classe}"><h2 id="${id}">${nom}</h2><div class="g">${sous}</div></div>`;
/** « 7 lots, 30 min en moyenne » ; la colonne étroite de Tests garde « en moyenne » pour la bulle et la lecture d'écran. */
function sousTitre(v, colonne) {
  const n = v.totaux[colonne], m = v.moyennes?.[colonne]?.minutes, moyenne = m > 0 ? duree(Math.round(m)) : '';
  if (!moyenne) return pluriel(n, 'lot');
  if (colonne === 'tests') return `<span data-bulle="${moyenne} en moyenne">${pluriel(n, 'lot')}, ${moyenne}</span><span class="lu"> en moyenne</span>`;
  return `${pluriel(n, 'lot')}, ${moyenne} en moyenne`;
}
function sousEntree({ n, ratees }) {
  if (!ratees) return n ? pluriel(n, 'lot conforme', 'lots conformes') : pluriel(0, 'lot');
  return `<b class="j">${ratees === n ? pluriel(n, 'lot raté', 'lots ratés') : `${pluriel(n, 'lot')}, dont ${ratees} raté${ratees > 1 ? 's' : ''}`}</b>`;
}

const LEGENDE = [['Barre', 'le temps déjà passé'], ['Trait blanc', 'la durée moyenne'], ['Jaune', 'à regarder'], ['Rouge', 'en panne'], ['Cadre tireté', 'en trop, en attente']];
const legende = () => `<section class="legende" data-testid="legende" aria-labelledby="t-legende"><h2 id="t-legende">Comment lire</h2><dl>${LEGENDE.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('')}</dl></section>`;

/**
 * Les machines de la vue avec leur rivière et leurs cartes, dans l'ordre de la configuration. Une carte de Code ou de Tests sans machine suivie (un travail
 * hors lot qui n'en nomme pas, ou en nomme une autre) va dans une dernière rivière, sans nom de machine : aucune carte de la vue ne se perd.
 */
export function machinesDe(v) {
  const suivies = (v.machines ?? []).flatMap((m) => {
    const r = v.rivieres?.find((x) => x.machine === m.nom);
    return r ? [{ m, r, cartes: (v.lots ?? []).filter((l) => l.machine === m.nom && l.colonne !== 'integres').sort((a, b) => (a.rang ?? 0) - (b.rang ?? 0)) }] : [];
  });
  const seules = (v.lots ?? []).filter((l) => (l.colonne === 'code' || l.colonne === 'tests') && !suivies.some(({ m }) => m.nom === l.machine));
  return seules.length ? [...suivies, { m: { nom: '', lu: v.maintenant }, r: { machine: '', texte: 'machine non suivie' }, cartes: seules }] : suivies;
}
export const deColonne = (v, colonne) => (v.lots ?? []).filter((l) => l.colonne === colonne);

/** Le parcours ; avant la première lecture, ses titres et ses machines seuls. */
function parcours(v, e, machines, rangs) {
  const lu = lueUneFois(v), o = { lu, maintenant: e.maintenant, moyennes: v.moyennes, choisi: e.choisi, large: e.disposition.large,
    arrete: v.complement?.donnees?.moteur?.etat === 'arrete', lue: relevePerime(v) };
  const si = (f) => (lu ? f() : ''), c = v.totaux?.correction, vide = (t) => (lu ? t : '');
  return `<main class="parcours" data-testid="parcours"><div class="cols">${titre('mac', 't-machines', 'Machines', si(() => dit(v.totaux.machines.texte)))}`
    + `${titre('code', 't-code', 'Code', si(() => sousTitre(v, 'code')))}${titre('tests', 't-tests', 'Tests', si(() => sousTitre(v, 'tests')))}`
    + `<div class="rivs">${machines.map((x, i) => riviere(x, rangs[i], { ...o, index: i, rienEnTests: lu && !i && o.large && !deColonne(v, 'tests').length })).join('')}</div>`
    + `${titre('rel', 't-relecture', 'Relecture', si(() => sousTitre(v, 'relecture')))}<div class="zrel"><div class="liste" data-testid="relecture" role="group" aria-labelledby="t-relecture">${liste(deColonne(v, 'relecture'), 3, 'relecture', vide('Rien ici'), o)}</div>`
    + `<div class="fleches"><span>refusé</span><span>corrigé</span></div><div data-testid="correction" role="group" aria-labelledby="t-correction"><h2 id="t-correction">Correction</h2>`
    + `<div class="sous g">${si(() => `${c.enCours} en cours, ${c.enFile} en file`)}</div><div class="liste">${liste(deColonne(v, 'correction'), 3, 'correction', vide('Rien à corriger'), o)}</div></div></div>`
    + `${titre('ent', 't-entree', 'Entrée', si(() => sousEntree(v.totaux.entree)))}<div class="zent"><div class="liste" data-testid="entree" role="group" aria-labelledby="t-entree">${liste(deColonne(v, 'entree'), 4, 'entree', vide('Personne n’attend'), o)}</div>${legende()}</div>`
    + `</div><div class="ferme"${v.totaux?.entree.ratees ? '' : ' hidden'}>fermé</div></main>`;
}

const panne = (erreur) => `<section class="panne" aria-labelledby="t-panne"><h2 id="t-panne">La salle ne peut rien lire</h2><p>Erreur dans cadence.yaml. Corrige-la puis relance <code>cadence salle</code>.</p><pre>${esc(erreur)}</pre></section>`;

/** Toute la page. `e` : l'état de la page (horloge, coupure, mouvement, lot choisi, disposition) ; `rangs` : les rangées de chaque machine. */
export const page = (v, e, machines, rangs) => `<h1>Salle des machines</h1><svg id="eau" aria-hidden="true"></svg>`
  + `<div class="gauche"><div class="g1">${etat(v, e)}${regarder(v)}</div><div class="g2">${afaire(v)}${evenements(v)}</div></div>`
  + (v.erreur ? panne(v.erreur) : parcours(v, e, machines, rangs));
