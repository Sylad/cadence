// « À bord » d'un run et les états de la salle des machines (L1126/t1, passe « maquette + spec » du 10-12) : ce que la page montre pour une vue,
// sans DOM (les tests jouent chaque ligne du tableau des états de la spec ici, puis sur la page). Les cases sont celles de la maquette ; celles
// que remplit une source déclarée (`salle.sources[].nom` : « moteur », « pré-lecture ») sont absentes quand la source ne l'est pas.
import { abandonne, colonneDe, duree, minutesDepuis } from './disposition.mjs';

const hhmm = (iso) => new Date(iso).toTimeString().slice(0, 5);
const estPrelecture = (nom) => /^pr[ée]-?lecture/i.test(nom ?? '');
const estLance = (e) => /^lanc[ée]$/.test(e.type);

/** Les cases de « À bord », dans l'ordre de la maquette : nom, ce qu'elle fait, couleur, et la source qui la remplit quand il en faut une. */
export const CASES = [
  { nom: 'Moteur', quoi: 'choisit le lot, la machine', couleur: '--cyan', source: 'moteur' },
  { nom: 'Session', quoi: 'lit, code, lance les tests ciblés', couleur: '--green' },
  { nom: 'Porte', quoi: 'compilation + suite complète, une fois', couleur: '--amber' },
  { nom: 'Revue auto', quoi: 'lecture seule, verdict', couleur: '--ink', source: 'moteur' },
  { nom: 'Pré-lecture locale', quoi: 'pré-lecture du diff, pistes au lead', couleur: '--dim', source: 'pré-lecture' },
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

/** Les lignes des sources déclarées qui parlent de ce run : son lot, sa machine (ou aucune), au plus tôt 10 min avant son lancement. */
export function lignesDuRun(r, evenements) {
  const lot = r.lot ? `${r.projet}:${r.lot}` : r.projet, t0 = Date.parse(r.debut) - 10 * 60_000;
  return evenements.filter((e) => e.source && !e.panne && (!e.machine || e.machine === r.machine) && (e.lot === lot || (!!r.lot && e.lot === r.lot)) && Date.parse(e.heure) >= t0);
}

/** L'état d'une case d'après des étapes du run : rouge ou en cours si l'une l'est, faite si toutes le sont, sinon en attente. */
function etatDe(etapes) {
  if (!etapes.length) return 'attente';
  if (etapes.some((e) => e.etat === 'rouge')) return 'rouge';
  if (etapes.some((e) => e.etat === 'actif')) return 'on';
  return etapes.every((e) => e.etat === 'fait') ? 'ok' : etapes.some((e) => e.etat === 'fait') ? 'on' : 'attente';
}

/**
 * Les cases de « À bord » pour un run : { nom, quoi, couleur, etat, texte }, `etat` = ok (fait), on (en cours), rouge, attente, ou sans (le
 * moteur n'a pas lancé ce run). `sources` : les noms des sources déclarées ; `fige` : la machine du run n'est plus lue (aucune durée ne court).
 */
export function casesDuRun(r, vue, maintenant = Date.now(), fige = false) {
  const sources = vue.sources ?? [], lignes = lignesDuRun(r, vue.evenements ?? []);
  const etapes = (noms) => r.etapes.filter((e) => noms.includes(e.nom));
  const depuis = (es) => { const d = es.find((e) => e.etat === 'actif')?.debut ?? es.find((e) => e.debut)?.debut; return d && !fige ? ` · ${duree(minutesDepuis(d, maintenant))}` : ''; };
  const texte = (etat, es, fait = '') => ({ ok: `✓ fait${fait ? ` · ${fait}` : ''}`, on: `● en cours${depuis(es)}`, rouge: `✕ ${r.raison}`, attente: 'en attente' })[etat];
  const cases = [];
  for (const c of CASES) {
    const base = { nom: c.nom, quoi: c.quoi, couleur: c.couleur };
    if (c.nom === 'Moteur') {
      if (!sources.includes('moteur')) continue;
      const l = lignes.find((e) => e.source === 'moteur' && estLance(e));
      cases.push({ ...base, etat: l ? 'ok' : 'sans', texte: l ? `✓ fait · ${hhmm(l.heure)}` : 'lancé à la main' });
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
    } else if (c.nom === 'Pré-lecture locale') {
      if (!sources.some(estPrelecture)) continue;
      const l = lignes.find((e) => estPrelecture(e.source));
      cases.push({ ...base, etat: l ? 'ok' : 'attente', texte: l ? `✓ fait · ${hhmm(l.heure)}` : 'en attente' });
    } else {
      const es = r.etapes.filter((e) => ['Intégré', 'En prod'].includes(colonneDe(e.nom))), etat = r.statut === 'fini' && !r.integre ? 'attente' : etatDe(es);
      cases.push({ ...base, etat, texte: texte(etat, es, r.integre ? `intégré ${r.integre}` : '') });
    }
  }
  return cases;
}

/** « portable · lancé par le moteur à 11 h 16 » : la machine, qui a lancé (le moteur si sa source le dit, sinon le lead quand un moteur est déclaré), l'heure. */
export function metaDuRun(r, vue) {
  const moteur = (vue.sources ?? []).includes('moteur'), l = lignesDuRun(r, vue.evenements ?? []).find((e) => e.source === 'moteur' && estLance(e));
  return `${r.machine} · lancé ${l ? 'par le moteur ' : moteur ? 'par le lead ' : ''}à ${hhmm(r.debut).replace(':', ' h ')}`;
}

/** Les 4 dernières lignes du journal d'un run : ses changements d'état et les lignes des sources qui parlent de lui, la plus récente d'abord. */
export function journalDuRun(r, evenements, n = 4) {
  const siennes = new Set(lignesDuRun(r, evenements));
  return evenements.filter((e) => !e.panne && ((e.run === r.id && e.machine === r.machine) || siennes.has(e))).slice(0, n);
}

/**
 * Les états de la page pour une vue (tableau de la spec) : ce qui est montré sous le titre et sous le ciel.
 * - `question` : les runs qui attendent une réponse (bandeau sous le titre, avec la commande pour répondre) ;
 * - `abandonnes` : ceux qui ne bougent plus depuis plus de 24 h (hors du ciel, ligne repliée, commande pour nettoyer) ;
 * - `enVol` : les runs dans le ciel qui n'ont pas fini ; `aucun` : le ciel est vide (« Aucun run en vol »).
 */
export function etatsDeLaVue(vue, maintenant = Date.now()) {
  const runs = vue.machines.flatMap((m) => m.runs), perdus = runs.filter((r) => abandonne(r, maintenant));
  const ciel = runs.filter((r) => r.statut !== 'fini' && !abandonne(r, maintenant));
  return {
    enVol: ciel.length, aucun: ciel.length === 0,
    question: ciel.filter((r) => r.statut === 'attend'),
    abandonnes: perdus.map((r) => ({ run: r, nettoyer: `cadence run --clore ${r.id}` })),
  };
}
