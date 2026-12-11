// « À bord » d'un run et les états de la salle des machines (L1126/t1, passe « maquette + spec » du 10-12) : ce que la page montre pour une vue,
// sans DOM (les tests jouent chaque ligne du tableau des états de la spec ici, puis sur la page). Les cases sont celles de la maquette ; celles
// que remplit une source déclarée (`salle.sources[].nom` : « moteur », « pré-lecture ») sont absentes quand la source ne l'est pas.
import { colonneDe, depuisBloque, duree, estQuestion, etiquetteRun, horsDuCiel, minutesDepuis, questionAncienne, remplacant } from './disposition.mjs';

const runsDe = (vue) => (vue.machines ?? []).flatMap((m) => m.runs);
const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
const estPrelecture = (nom) => /^pr[ée]-?lecture/i.test(nom ?? '');
const estLance = (e) => /^lanc[ée]$/.test(e.type);
/** Le fichier d'une pré-lecture nommé dans une ligne (« pré-lecture <outil> : <dossier>/diff-….md »). */
const PRELECTURE = /pr[ée]-?lecture[^:()]*:\s*([^\s)]+)/i;

/** Les cases de « À bord », dans l'ordre de la maquette : nom, ce qu'elle fait, couleur, et la source qui la remplit quand il en faut une. */
export const CASES = [
  { nom: 'Moteur', quoi: 'choisit le lot, la machine', couleur: '--cyan', source: 'moteur' },
  { nom: 'Session', quoi: 'lit, code, lance les tests ciblés', couleur: '--green' },
  { nom: 'Porte', quoi: 'compilation + suite complète, une fois', couleur: '--amber' },
  { nom: 'Revue auto', quoi: 'lecture seule, verdict', couleur: '--ink', source: 'moteur' },
  { nom: 'IA locale', quoi: 'pré-lecture du diff, pistes au lead', couleur: '--dim', source: 'pré-lecture' },
  { nom: 'Lead', quoi: 'verdict, intégration, mise en prod', couleur: '--mag' },
];

/** Le mot du fil pour un type d'événement, en capitales comme la maquette (LANCÉ, REVUE, INTÉGRÉ…). */
const MOTS = { lance: 'lancé', integration: 'intégration', integre: 'intégré', bloque: 'bloqué', etape: 'étape' };
export const motDe = (type) => (MOTS[type] ?? type).toUpperCase();
/** La couleur du mot : celles de la maquette (lancé cyan, fini vert, intégré magenta, correction ambre), rouge pour un blocage. */
export function couleurDuMot(type) {
  if (/^lanc/.test(type)) return '--cyan';
  if (/^int[ée]gr/.test(type) || type === 'livré') return '--mag';
  if (type === 'fini' || type === 'session') return '--green';
  if (type === 'bloque') return '--red';
  if (/^correction/.test(type) || type === 'question' || type === 'source') return '--amber';
  return '--ink';
}

/** Deux mots d'une source précèdent le lancement de leur run (le moteur choisit le lot, puis lance ; une étape déclarée peut le faire) : de 10 min au plus. */
const AVANCE_MS = 10 * 60_000;
export const precedeSonRun = (e) => /^lanc[ée]$/.test(e.type) || e.type === 'etape';
const cleLot = (r) => (r.lot ? `${r.projet}:${r.lot}` : r.projet);
const duLot = (e, r) => (!e.machine || e.machine === r.machine) && (e.lot === cleLot(r) || (!!r.lot && e.lot === r.lot));

/**
 * Le run d'une ligne de source (revue L1126/t1 du 10-12 23 h 42) : parmi les runs de son lot (et de sa machine quand elle en nomme une), le dernier
 * lancé avant elle. Une ligne LANCÉ ou une étape déclarée peut précéder son lancement de 10 min ; une REVUE, un LIVRÉ, une intégration suivent
 * toujours leur run. Une ligne écrite après le lancement du run suivant du même lot est donc à ce run-là, jamais à l'ancien.
 */
export function runDeLaLigne(e, runs) {
  const t = Date.parse(e.heure) + (precedeSonRun(e) ? AVANCE_MS : 0);
  return runs.filter((r) => duLot(e, r) && Date.parse(r.debut) <= t).sort((a, b) => b.debut.localeCompare(a.debut) || b.id.localeCompare(a.id))[0];
}

/** Les lignes des sources déclarées qui parlent de ce run : celles dont il est le run (runDeLaLigne), parmi tous les runs de la vue (`runs`). */
export function lignesDuRun(r, evenements, runs = [r]) {
  const meme = (x) => !!x && x.id === r.id && x.machine === r.machine, tous = runs.some(meme) ? runs : [...runs, r];
  return evenements.filter((e) => e.source && !e.panne && meme(runDeLaLigne(e, tous)));
}

/** L'état d'une case d'après des étapes du run : rouge ou en cours si l'une l'est, faite si toutes le sont, sinon en attente. */
function etatDe(etapes) {
  if (!etapes.length) return 'attente';
  if (etapes.some((e) => e.etat === 'rouge')) return 'rouge';
  if (etapes.some((e) => e.etat === 'actif')) return 'on';
  return etapes.every((e) => e.etat === 'fait') ? 'ok' : etapes.some((e) => e.etat === 'fait') ? 'on' : 'attente';
}

/**
 * Les cases de « À bord » pour un run : { nom, quoi, couleur, etat, texte }, `etat` = ok (fait), on (en cours), rouge, attente, ou na (détail non lu : run vu par
 * le moteur seulement, spec v3 R2). `sources` : les noms des sources déclarées ; `fige` : la machine du run n'est plus lue (aucune durée ne court).
 */
export function casesDuRun(r, vue, maintenant = Date.now(), fige = false) {
  const sources = vue.sources ?? [], lignes = lignesDuRun(r, vue.evenements ?? [], runsDe(vue));
  const etapes = (noms) => r.etapes.filter((e) => noms.includes(e.nom));
  // spec v3, R2 : un run vu par le moteur seulement — ce que seule sa machine sait (session, porte) n'est pas lu ; le journal remplit le reste
  const nonLu = (base) => ({ ...base, etat: 'na', texte: 'détail non lu (machine non lue)' });
  const depuis = (es) => { const d = es.find((e) => e.etat === 'actif')?.debut ?? es.find((e) => e.debut)?.debut; return d && !fige ? ` · ${duree(minutesDepuis(d, maintenant))}` : ''; };
  const texte = (etat, es, fait = '') => ({ ok: `✓ fait${fait ? ` · ${fait}` : ''}`, on: `● en cours${depuis(es)}`, rouge: `✕ ${r.raison}`, attente: 'en attente' })[etat];
  const cases = [];
  for (const c of CASES) {
    const base = { nom: c.nom, quoi: c.quoi, couleur: c.couleur };
    if (c.nom === 'Moteur') {
      if (!sources.includes('moteur')) continue;
      const l = lignes.find((e) => e.source === 'moteur' && estLance(e));
      cases.push({ ...base, etat: 'ok', texte: l ? `✓ fait · ${hhmm(l.heure)}` : 'lancé à la main par le lead' }); // maquette v3 : fait, à la main
    } else if (r.moteur && (c.nom === 'Session' || c.nom === 'Porte')) {
      cases.push(nonLu(base));
    } else if (c.nom === 'Session') {
      const es = etapes(['Session', 'Lecture', 'Code', 'Tests']), etat = etatDe(es);
      cases.push({ ...base, quoi: r.modele ? `${r.modele} · ${c.quoi}` : c.quoi, etat, texte: texte(etat, es) });
    } else if (c.nom === 'Porte') {
      const es = etapes(['Porte']), etat = etatDe(es);
      cases.push({ ...base, etat, texte: texte(etat, es) });
    } else if (c.nom === 'Revue auto') {
      const es = etapes(['Revue']);
      if (!sources.includes('moteur') && !es.length) continue;
      const l = lignes.find((e) => e.type === 'revue'), etat = l ? 'ok' : etatDe(es);
      cases.push({ ...base, etat, texte: texte(etat, es, l?.texte ?? '') });
    } else if (c.nom === 'IA locale') {
      if (!sources.some(estPrelecture)) continue;
      // une ligne d'une source « pré-lecture », ou une ligne du run qui nomme le fichier de sa pré-lecture (« FINI … pré-lecture <outil> : <fichier> »)
      const l = lignes.find((e) => estPrelecture(e.source) || PRELECTURE.test(e.texte)), fichier = l && PRELECTURE.exec(l.texte)?.[1];
      cases.push({ ...base, etat: l ? 'ok' : 'attente', texte: l ? `✓ fait · ${hhmm(l.heure)}${fichier ? ` · ${fichier.split('/').at(-1)}` : ''}` : 'en attente' });
    } else {
      const es = r.etapes.filter((e) => ['Intégré', 'En prod'].includes(colonneDe(e.nom))), etat = r.statut === 'fini' && !r.integre ? 'attente' : etatDe(es);
      cases.push({ ...base, etat, texte: texte(etat, es, r.integre ? `intégré ${r.integre}` : '') });
    }
  }
  return cases;
}

/** « portable · lancé par le moteur à 11 h 16 » : la machine, qui a lancé (le moteur si sa source le dit, sinon le lead quand un moteur est déclaré), l'heure. */
export function metaDuRun(r, vue) {
  const moteur = (vue.sources ?? []).includes('moteur'), l = lignesDuRun(r, vue.evenements ?? [], runsDe(vue)).find((e) => e.source === 'moteur' && estLance(e));
  return `${r.machine} · lancé ${l ? 'par le moteur ' : moteur ? 'par le lead ' : ''}à ${hhmm(r.debut).replace(':', ' h ')}`;
}

/**
 * La case d'une ligne du journal « À bord », comme la maquette (« Moteur », « Session », « Porte »…, dans la couleur de la case) : le lancement
 * par le moteur, la revue, la pré-lecture, la porte, l'intégration ou la livraison ; tout le reste est la session. Un blocage reste rouge.
 */
export function caseDeLigne(e) {
  const c = (nom) => CASES.find((x) => x.nom === nom);
  const k = e.source === 'moteur' && estLance(e) ? c('Moteur') : e.type === 'revue' ? c('Revue auto') : estPrelecture(e.source) ? c('IA locale')
    : e.type === 'porte' ? c('Porte') : /^int[ée]gr|^livr/.test(e.type) ? c('Lead') : c('Session');
  return { nom: k.nom, couleur: e.type === 'bloque' ? '--red' : k.couleur };
}

/** Les 4 dernières lignes du journal d'un run : ses changements d'état et les lignes des sources qui parlent de lui, la plus récente d'abord. */
export function journalDuRun(r, evenements, n = 4, runs = [r]) {
  const siennes = new Set(lignesDuRun(r, evenements, runs));
  return evenements.filter((e) => !e.panne && ((e.run === r.id && e.machine === r.machine) || siennes.has(e))).slice(0, n);
}

/**
 * Les états de la page pour une vue (tableau de la spec) : ce qui est montré sous le titre et sous le ciel.
 * - `question` : les runs qui attendent une réponse (bandeau sous le titre, avec la commande pour répondre) ;
 * - `abandonnes` : ceux qui ne bougent plus depuis plus de 24 h, dont le lot a été relancé depuis (`relance` : l'heure du run qui le remplace) ou
 *   dont le processus est arrêté (`arrete` : son dernier signe de vie) :
 *   hors du ciel, ligne repliée, commande pour nettoyer (`nettoyer`, absente pour un run vu par le moteur seulement) ;
 * - `enVol` : les runs vivants qui avancent (revue du 10-12 23 h 45 : ni un bloqué, ni une question, ni un run arrêté) ;
 * - `aucun` : le ciel est vide (« Aucun run en vol »).
 */
export function etatsDeLaVue(vue, maintenant = Date.now()) {
  const runs = vue.machines.flatMap((m) => m.runs), perdus = runs.filter((r) => horsDuCiel(r, maintenant, runs));
  const ciel = runs.filter((r) => r.statut !== 'fini' && !horsDuCiel(r, maintenant, runs));
  return {
    // les runs vus par le moteur sur une machine non lue comptent (spec v3, R2) : ils sont dans le ciel, en vol. Revue de L1126/t3 (mineur 5) : une
    // question de plus de 2 h n'est plus dans le ciel (R5) ; seule, elle laisse le ciel vide (« Aucun run en vol »)
    enVol: ciel.filter((r) => r.statut === 'vol').length, aucun: ciel.every((r) => questionAncienne(r, maintenant)),
    // toutes les questions en attente, même sorties du ciel (R5 : plus de 2 h), la plus ancienne d'abord
    question: ciel.filter((r) => r.statut === 'attend').sort((a, b) => a.dernier.localeCompare(b.dernier)),
    // revue de L1126/t5 (majeur 2) : un run vu par le moteur seulement n'est pas un run de `cadence run` — aucune commande `--clore` pour lui
    abandonnes: perdus.map((r) => { const x = remplacant(r, runs); return { run: r, ...(r.moteur ? {} : { nettoyer: `cadence run --clore ${r.id}` }), ...(x ? { relance: x.debut } : r.arrete ? { arrete: r.fin ?? r.dernier } : {}) }; }),
  };
}

/** Un run vu par le moteur seulement, que le journal dit arrêté par le lead (« ARRÊT <machine> <lot> : … par le lead »). */
export const arretDuLead = (r) => !!r.moteur && r.statut === 'bloque' && /^arr[êe]t écrit par le moteur\b.*\bpar le lead\b/i.test(r.raison ?? '');

/**
 * La ligne repliée d'un run sorti du ciel : `texte`, et `commande` quand une commande le nettoie. Un run vu par le moteur seulement (L1126/t6) :
 * « run du moteur sans fin écrite — vérifier sur <machine> », sans commande (ce n'est pas un run de `cadence run`).
 */
export function ligneRepliee({ run: r, nettoyer, relance, arrete }, maintenant = Date.now()) {
  const ou = `${etiquetteRun(r)} sur ${r.machine}, `;
  // L1126/t7 (revue de t6, mineur 4) : relancé depuis, ou arrêté par le lead (« ARRÊT … par le lead » au journal), on sait ce qu'il est devenu
  if (r.moteur) return { texte: relance ? `${ou}relancé à ${hhmm(relance)}` : arretDuLead(r) ? `${ou}arrêté par le lead` : `${ou}run du moteur sans fin écrite — vérifier sur ${r.machine}` };
  const quoi = relance ? `relancé à ${hhmm(relance)}` : arrete ? `arrêté vers ${hhmm(arrete)}` : `sans bouger depuis ${duree(minutesDepuis(depuisBloque(r), maintenant))}`;
  return { texte: `${ou}${quoi} — nettoyer :`, commande: nettoyer };
}

/**
 * Le titre de la ligne repliée : « 2 runs abandonnés » (plus de 24 h sans bouger), « arrêtés » dès que l'un y est parce que son processus est
 * arrêté ou son lot relancé ; les runs vus par le moteur seulement sont comptés à part (on ne sait pas s'ils sont arrêtés : L1126/t6).
 */
export function titreReplies(abandonnes) {
  // un run du moteur relancé depuis, ou arrêté par le lead, n'est pas « sans fin écrite » : il est arrêté, compté avec les autres (L1126/t7)
  const sansFin = (x) => !!x.run.moteur && !x.relance && !arretDuLead(x.run);
  const lus = abandonnes.filter((x) => !sansFin(x)), nm = abandonnes.length - lus.length, s = (n) => (n > 1 ? 's' : '');
  const mot = lus.every((x) => !x.relance && !x.arrete && !x.run.moteur) ? 'abandonné' : 'arrêté';
  return [lus.length ? `${lus.length} run${s(lus.length)} ${mot}${s(lus.length)}` : '', nm ? `${nm} run${s(nm)} du moteur sans fin écrite` : ''].filter(Boolean).join(' · ');
}

/** Répondre à une question : la commande du run ; pour un run vu par le moteur seulement, sa machine (aucune commande d'ici ne l'atteint). */
export const reponseQuestion = (r) => (r.moteur ? { texte: `vue par le moteur — répondre sur ${r.machine}` } : { texte: 'répondre :', commande: r.reprendre ?? `cadence run --reponse ${r.id} "…"` });

const hm = (iso) => hhmm(iso).replace(':', ' h ');
/** « depuis hier 18 h 11 », « depuis 08 h 40 », « depuis le 09/12 à 18 h 11 » : l'heure d'un fait, dite par rapport au jour de `maintenant`. */
export function depuisQuand(iso, maintenant = Date.now()) {
  const d = new Date(iso), jour = new Date(maintenant), hier = new Date(maintenant);
  hier.setDate(jour.getDate() - 1);
  if (d.toDateString() === jour.toDateString()) return `depuis ${hm(iso)}`;
  if (d.toDateString() === hier.toDateString()) return `depuis hier ${hm(iso)}`;
  return `depuis le ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} à ${hm(iso)}`;
}

/** Le bandeau d'une question (spec v3, R5) : « question posée depuis hier 18 h 11 · hors place ». */
export const texteQuestion = (r, maintenant = Date.now()) => `${r.raison} ${depuisQuand(r.dernier, maintenant)}${estQuestion(r) ? ' · hors place' : ''}`;

/** Pourquoi une machine n'est pas lue, en quelques mots (spec v3, R2) : « ssh : cadence absent » pour « bash: cadence: command not found ». */
export function raisonNonLue(m) {
  const e = m.erreur ?? '', par = m.lire === 'local' ? 'lecture' : m.lire;
  if (/\bcadence\b.*(command not found|not found|introuvable)|(command not found|introuvable).*\bcadence\b/i.test(e)) return `${par} : cadence absent`;
  return `${par} : ${e}`;
}

/** Depuis quand une machine n'est pas lue : sa dernière lecture réussie, sinon le premier échec (« non lue depuis 09:00 »). */
export const nonLueDepuis = (m) => m.lu ?? m.erreurDepuis;

/**
 * Le bandeau des machines non lues (spec v3, zone 2) : une ligne par (heure, raison), ses machines nommées ensemble ; `moteur` quand leurs runs
 * viennent du journal du moteur et sont dans le ciel.
 */
export function bandeauNonLues(vue, maintenant = Date.now()) {
  // L1126/t7 : « dessinés en contour » ne se dit que d'un run du journal encore dans le ciel (replié — relancé, 24 h — il n'y est plus dessiné)
  const groupes = new Map(), tous = runsDe(vue), auCiel = (r) => !!r.moteur && !horsDuCiel(r, maintenant, tous) && !questionAncienne(r, maintenant);
  for (const m of vue.machines.filter((x) => x.erreur)) {
    const depuis = nonLueDepuis(m), raison = raisonNonLue(m), k = `${depuis ? hhmm(depuis) : ''}|${raison}`;
    const g = groupes.get(k) ?? { noms: [], depuis: depuis ? hhmm(depuis) : '', raison, moteur: false };
    g.noms.push(m.nom); g.moteur ||= m.runs.some(auCiel);
    groupes.set(k, g);
  }
  return [...groupes.values()].map((g) => {
    const n = g.noms.length;
    return { ...g, texte: `${n > 1 ? 'non lues' : 'non lue'}${g.depuis ? ` depuis ${g.depuis}` : ''} (${g.raison})`
      + (g.moteur ? ` — ${n > 1 ? 'leurs' : 'ses'} runs viennent du journal du moteur, dessinés en contour` : '') };
  });
}
