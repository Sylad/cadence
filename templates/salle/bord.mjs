// « À bord » d'un run et les états de la salle des machines (L1126/t1, passe « maquette + spec » du 10-12) : ce que la page montre pour une vue,
// sans DOM (les tests jouent chaque ligne du tableau des états de la spec ici, puis sur la page). Les cases sont celles de la maquette ; celles
// que remplit une source déclarée (`salle.sources[].nom` : « moteur », « pré-lecture ») sont absentes quand la source ne l'est pas.
import { colonneDe, depuisBloque, depuisLe, duree, estQuestion, etiquetteRun, horsDuCiel, jourDe, lueA, minutesDepuis, poseeLe, quandLe, questionAncienne, questionPerimee, relanceLe, surLaCarte, texteLueA, tranche } from './disposition.mjs';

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
/**
 * La couleur du mot : celles de la maquette (lancé cyan, fini vert, intégré magenta, correction ambre), rouge pour un blocage. Une question de run
 * s'adresse au lead (L1189, D-71 : plus aucun texte orange pour elle) : son mot est gris.
 */
export function couleurDuMot(type) {
  if (/^lanc/.test(type)) return '--cyan';
  if (/^int[ée]gr/.test(type) || type === 'livré') return '--mag';
  if (type === 'fini' || type === 'session') return '--green';
  if (type === 'bloque') return '--red';
  if (type === 'question') return '--dim';
  if (/^correction/.test(type) || type === 'source') return '--amber';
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

/** Ce que dit, au survol de son heure, une ligne du fil dont le jour n'est pas sûr (`heureSeule`). */
export const TITRE_HEURE_SEULE = 'heure sans date dans le journal : ligne hors des compteurs du jour et des runs';

/**
 * Les lignes des sources déclarées qui parlent de ce run : celles dont il est le run (runDeLaLigne), parmi tous les runs de la vue (`runs`). Une ligne
 * d'heure seule (`heureSeule` : jour pas sûr) n'est à aucun run.
 */
export function lignesDuRun(r, evenements, runs = [r]) {
  const meme = (x) => !!x && x.id === r.id && x.machine === r.machine, tous = runs.some(meme) ? runs : [...runs, r];
  return evenements.filter((e) => e.source && !e.panne && !e.heureSeule && meme(runDeLaLigne(e, tous)));
}

/** L'état d'une case d'après des étapes du run : rouge ou en cours si l'une l'est, faite si toutes le sont, sinon en attente. */
function etatDe(etapes) {
  if (!etapes.length) return 'attente';
  if (etapes.some((e) => e.etat === 'rouge')) return 'rouge';
  if (etapes.some((e) => e.etat === 'actif')) return 'on';
  return etapes.every((e) => e.etat === 'fait') ? 'ok' : etapes.some((e) => e.etat === 'fait') ? 'on' : 'attente';
}

/**
 * Les cases de « À bord » pour un run : { nom, quoi, couleur, etat, texte }, `etat` = ok (fait), on (en cours), rouge ou attente.
 * `sources` : les noms des sources déclarées ; `fige` : la machine du run n'est plus lue (aucune durée ne court : « en cours à la dernière lecture »).
 */
export function casesDuRun(r, vue, maintenant = Date.now(), fige = false) {
  const sources = vue.sources ?? [], lignes = lignesDuRun(r, vue.evenements ?? [], runsDe(vue));
  const etapes = (noms) => r.etapes.filter((e) => noms.includes(e.nom));
  const depuis = (es) => { const d = es.find((e) => e.etat === 'actif')?.debut ?? es.find((e) => e.debut)?.debut; return d ? ` · ${duree(minutesDepuis(d, maintenant))}` : ''; };
  const texte = (etat, es, fait = '') => ({ ok: `✓ fait${fait ? ` · ${fait}` : ''}`, on: `● en cours${fige ? ' à la dernière lecture' : depuis(es)}`, rouge: `✕ ${es.find((e) => e.etat === 'rouge' && e.note)?.note ?? r.raison}`, attente: 'en attente' })[etat];
  const cases = [];
  for (const c of CASES) {
    const base = { nom: c.nom, quoi: c.quoi, couleur: c.couleur };
    if (c.nom === 'Moteur') {
      if (!sources.includes('moteur')) continue;
      const l = lignes.find((e) => e.source === 'moteur' && estLance(e));
      cases.push({ ...base, etat: 'ok', texte: l ? `✓ fait · ${hhmm(l.heure)}` : 'lancé à la main par le lead' }); // maquette v3 : fait, à la main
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
 * - `question` : les runs qui attendent une réponse (sous l'icône « ? N » de l'en-tête, L1189, avec la commande pour répondre) ;
 * - `abandonnes` : ceux qui ne bougent plus depuis plus de 24 h, dont le lot a été relancé depuis (`relance` : l'heure du run qui le remplace),
 *   tranché par le lead (`tranche`, L1232 : « mis de côté jusqu'au 30-12 ») ou dont le processus est arrêté (`arrete` : son dernier signe de
 *   vie), et les questions sans réponse depuis plus de 14 jours (`question`, L1297 : l'heure où elle a été posée) : hors du ciel, ligne repliée, commande de son geste (`nettoyer`, gesteReplie) ;
 * - `enVol` : les runs vivants qui avancent (revue du 10-12 23 h 45 : ni un bloqué, ni une question, ni un run arrêté), lus sur leur machine —
 *   L1126/t8 : un run resté de la dernière lecture d'une machine qu'on ne lit plus n'est pas compté, rien ne dit qu'il vole encore ;
 * - `aucun` : le ciel est vide ; `vide` : ce que la page écrit alors (« Aucun run en vol », ou ce qu'on ignore quand une machine n'est pas lue) ;
 * - `nonLues` : les noms des machines qu'on ne lit pas à jour — injoignables, figées, ou en première lecture (L1126/t9 : tant qu'une machine n'a
 *   pas répondu, ses runs sont inconnus, la page ne dit ni « Aucun run en vol » tout court ni « runs en vol » sans « (machines lues) »).
 */
export function etatsDeLaVue(vue, maintenant = Date.now()) {
  const runs = vue.machines.flatMap((m) => m.runs), lue = new Map(vue.machines.flatMap((m) => m.runs.map((r) => [r, lueA(m, r)])));
  const hors = (r) => horsDuCiel(r, maintenant, runs, lue.get(r));
  const perdus = runs.filter(hors), ciel = runs.filter((r) => r.statut !== 'fini' && !hors(r));
  const nonLues = vue.machines.filter((m) => m.erreur || m.figeDepuis || m.enLecture).map((m) => m.nom);
  // revue de L1126/t3 (mineur 5) : une question de plus de 2 h n'est plus dans le ciel (R5) ; seule, elle laisse le ciel vide
  const aucun = ciel.every((r) => questionAncienne(r, maintenant));
  return {
    enVol: ciel.filter((r) => r.statut === 'vol' && !lue.get(r)).length, aucun, nonLues,
    // jamais « Aucun run en vol » affirmé d'une machine qu'on ne lit pas (L1126/t8)
    vide: !nonLues.length ? 'Aucun run en vol' : nonLues.length === vue.machines.length ? 'Runs inconnus : aucune machine lue'
      : `Aucun run en vol sur les machines lues · runs inconnus sur ${nonLues.join(', ')}`,
    // toutes les questions en attente, même sorties du ciel (R5 : plus de 2 h), la plus ancienne d'abord
    question: ciel.filter((r) => r.statut === 'attend').sort((a, b) => poseeLe(a).localeCompare(poseeLe(b))),
    abandonnes: perdus.map((r) => { const relance = relanceLe(r, runs); return { run: r, nettoyer: gesteReplie(r, relance ?? tranche(r)).commande,
      ...(relance ? { relance } : tranche(r) ? { tranche: tranche(r) } : r.arrete ? { arrete: r.fin ?? r.dernier } : questionPerimee(r, maintenant) ? { question: poseeLe(r) } : {}) }; }),
  };
}

/** Le libellé du compteur « runs en vol » : il dit sur quoi il porte dès qu'une machine n'est pas lue à jour (L1126/t8), première lecture comprise (t9). */
export const libelleEnVol = (etats) => (etats.nonLues.length ? 'runs en vol (machines lues)' : 'runs en vol');

/** « relancé à 09:00 », « arrêté hier vers 22:56 », « relancé le 26/12 à 09:00 » (L1297 : la ligne repliée garde des runs de plusieurs jours). */
const leJour = (quoi, mot, iso, maintenant) => { const j = jourDe(iso, maintenant); return `${quoi} ${j ? `${j} ` : ''}${mot} ${hhmm(iso)}`; };

/**
 * L1297 : le geste d'un run de la ligne repliée, celui que `cadence run` accepte : `--clore`, sa reprise quand --clore le refuse, rien tant qu'un
 * processus le tient. Sa machine le dit (`nettoyage`, salle-etapes.ts) ; une version plus ancienne non : un run qui attend ou arrêté en route se
 * reprend, un run muet est tenu. `reparti` (lot relancé ou tranché) : le reprendre referait un travail reparti, rien à lancer.
 */
function gesteReplie(r, reparti) {
  const n = r.nettoyage ?? (r.statut === 'attend' || r.raison === 'processus du run arrêté' ? 'reprendre' : /sans événement/.test(r.raison) ? 'tenu' : 'clore');
  if (n === 'tenu') return { suite: 'son processus tourne encore', commande: '' };
  if (n === 'clore') return { suite: 'nettoyer :', commande: `cadence run --clore ${r.id}` };
  if (reparti) return { suite: 'rien à lancer', commande: '' };
  return { suite: estQuestion(r) ? 'répondre :' : 'reprendre :', commande: reponseQuestion(r).commande };
}

/** La ligne repliée d'un run sorti du ciel : `texte`, et `commande`, celle de son geste (vide : aucune). */
export function ligneRepliee({ run: r, nettoyer, relance, tranche: decision, arrete, question }, maintenant = Date.now()) {
  const quoi = relance ? leJour('relancé', 'à', relance, maintenant) : decision ? decision : arrete ? leJour('arrêté', 'vers', arrete, maintenant) : question ? `question sans réponse ${depuisQuand(question, maintenant)}` : `sans bouger depuis ${duree(minutesDepuis(depuisBloque(r), maintenant))}`;
  return { texte: `${etiquetteRun(r)} sur ${r.machine}, ${quoi} — ${gesteReplie(r, relance ?? decision).suite}`, commande: nettoyer };
}

/** Le titre de la ligne repliée : « 2 runs abandonnés » (plus de 24 h sans bouger), « arrêtés » dès que l'un y est parce que son processus est arrêté ou son lot relancé. */
export function titreReplies(abandonnes) {
  const n = abandonnes.length, s = n > 1 ? 's' : '', mot = abandonnes.every((x) => !x.relance && !x.arrete && !x.tranche) ? 'abandonné' : 'arrêté';
  return n ? `${n} run${s} ${mot}${s}` : '';
}

/** Répondre à une question : la commande du run. */
export const reponseQuestion = (r) => ({ texte: 'répondre :', commande: r.reprendre ?? `cadence run --reponse ${r.id} "…"` });

/**
 * Le nom de l'icône des questions (L1189, D-71) pour un lecteur d'écran : combien de runs attendent (une question, ou un quota : la même liste que
 * `question` d'etatsDeLaVue), et pour qui (le lead, pas qui regarde la salle).
 */
export const libelleQuestions = (n) => `${n} run${n > 1 ? 's' : ''} en attente d'une réponse ou d'un quota, pour le lead : détail et commande dans la bulle`;

const hm = (iso) => hhmm(iso).replace(':', ' h ');
/** « depuis hier 18 h 11 », « depuis 08 h 40 », « depuis le 09/12 à 18 h 11 » : l'heure d'un fait, dite par rapport au jour de `maintenant`. */
export function depuisQuand(iso, maintenant = Date.now()) {
  const d = new Date(iso), jour = new Date(maintenant), hier = new Date(maintenant);
  hier.setDate(jour.getDate() - 1);
  if (d.toDateString() === jour.toDateString()) return `depuis ${hm(iso)}`;
  if (d.toDateString() === hier.toDateString()) return `depuis hier ${hm(iso)}`;
  return `depuis le ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} à ${hm(iso)}`;
}

/**
 * Le texte d'une question, dans la bulle de l'icône des questions (spec v3, R5 ; L1189) : « question posée depuis hier 18 h 11 · hors place » ; `vuA` (lueA) : sa machine n'est plus lue, la
 * question est celle de sa dernière lecture (« · lue à 09:12 » : on ne sait pas si elle attend encore).
 */
export const texteQuestion = (r, maintenant = Date.now(), vuA = undefined) => `${r.raison} ${depuisQuand(poseeLe(r), maintenant)}${estQuestion(r) ? ' · hors place' : ''}${vuA ? ` · ${texteLueA(vuA, maintenant)}` : ''}`;

/**
 * Pourquoi une machine n'est pas lue, en quelques mots : « ssh : cadence absent » pour « bash: cadence: command not found », « ssh : version
 * de cadence sans salle (à mettre à jour) » pour une version qui ne connaît pas la commande — cadence 3.1.1 écrit « cadence : outil inconnu :
 * salle (cadence --help) » (bin/cadence.js ; L1126/t9, revue de t8, majeur 2) —, sinon le message de la lecture.
 */
export function raisonNonLue(m) {
  const e = m.erreur ?? '', par = m.lire === 'local' ? 'lecture' : m.lire;
  if (/\bcadence\b.*(command not found|not found|introuvable)|(command not found|introuvable).*\bcadence\b/i.test(e)) return `${par} : cadence absent`;
  if (/(outil inconnu|commande inconnue|unknown command)\s*:?\s*['"«]?\s*salle\b/i.test(e)) return `${par} : version de cadence sans salle (à mettre à jour)`;
  return `${par} : ${e}`;
}

/** Depuis quand une machine n'est pas lue : sa dernière lecture réussie, sinon le premier échec (« non lue depuis 09:00 »). */
export const nonLueDepuis = (m) => m.lu ?? m.erreurDepuis;

/**
 * Ce qu'une machine dit sur sa ligne quand ses runs ne sont plus actuels : « non lue depuis 09:00 » (la lecture échoue) ou « figée depuis 09:00 »
 * (lue, mais son instantané n'est plus réécrit), avec le jour quand ce n'est pas aujourd'hui (« depuis hier à 09:00 », « depuis le 11/12 à
 * 09:00 ») ; rien pour une machine lue.
 */
export function panneDe(m, maintenant = Date.now()) {
  if (m.erreur) return `non lue${nonLueDepuis(m) ? ` ${depuisLe(nonLueDepuis(m), maintenant)}` : ''}`;
  return m.figeDepuis ? `figée ${depuisLe(m.figeDepuis, maintenant)}` : '';
}

/** Ce qu'une machine qu'on ne lit pas à jour dit de ses runs quand aucun n'est dessiné dans son ciel (L1126/t8) : jamais un ciel vide muet. */
export const cielInconnu = (m) => (m.erreur ? 'runs inconnus : machine non lue' : m.figeDepuis ? 'runs inconnus : machine figée' : '');

/**
 * Le bandeau des machines qu'on ne lit pas à jour (spec v3, zone 2 ; L1126/t8) : une ligne par (jour et heure, raison, ce qui est dessiné), ses
 * machines nommées ensemble — « non lue depuis HH:MM — <raison> », « figée depuis HH:MM — son état n'est plus réécrit », avec le jour quand ce
 * n'est pas aujourd'hui (depuisLe : les mots de « lue … » des avions ; deux machines non lues à la même heure de deux jours ont deux lignes). La suite dit ce que
 * montre leur ciel, comme une légende : « runs inconnus », ou les runs de la dernière lecture, « dessinés en contour ».
 */
export function bandeauNonLues(vue, maintenant = Date.now()) {
  const groupes = new Map(), tous = runsDe(vue);
  for (const m of vue.machines.filter((x) => x.erreur || x.figeDepuis)) {
    const iso = m.erreur ? nonLueDepuis(m) : m.figeDepuis, depuis = iso ? quandLe(iso, maintenant) : '';
    const raison = m.erreur ? raisonNonLue(m) : 'son état n’est plus réécrit', figee = !m.erreur;
    const contour = surLaCarte(m, maintenant, tous).some((r) => r.statut !== 'fini'), k = JSON.stringify([figee, depuis, raison, contour]);
    const g = groupes.get(k) ?? { noms: [], depuis, raison, figee, contour };
    g.noms.push(m.nom);
    groupes.set(k, g);
  }
  return [...groupes.values()].map((g) => {
    const p = g.noms.length > 1, mot = g.figee ? (p ? 'figées' : 'figée') : (p ? 'non lues' : 'non lue');
    return { ...g, texte: `${mot}${g.depuis ? ` depuis ${g.depuis}` : ''} — ${g.raison} · `
      + (g.contour ? `les runs de ${p ? 'leur' : 'sa'} dernière lecture restent dessinés en contour (« lue à… »)` : 'runs inconnus') };
  });
}

/** La clé du navigateur (localStorage) où la page garde le tri de l'océan choisi. */
export const CLE_TRI_OCEAN = 'cadence.salle.tri-ocean';
/** Le tri de l'océan d'après le choix gardé : « priorite » s'il est écrit tel quel, sinon « commits », le défaut (D-63, spec v3 § 2 point 6). */
export const triOcean = (garde) => (garde === 'priorite' ? 'priorite' : 'commits');
/**
 * L'océan dans l'ordre choisi (D-63, décision de Sylvain du 11-12) : « commits », du plus grand au plus petit compte des 30 derniers jours, à
 * égalité dans l'ordre `priority:` (le rang), un compte illisible (git en échec, « — ») en dernier ; « priorite », l'ordre `priority:`.
 */
export function trierOcean(projets, tri) {
  const rang = (a, b) => a.rang - b.rang;
  return [...projets].sort(tri === 'priorite' ? rang : (a, b) => (b.commits30 ?? -1) - (a.commits30 ?? -1) || rang(a, b));
}

/**
 * L1186 (D-70) : la ligne du compteur du jour en tête de la page (celle de `cadence lead jour`) ; null sans compteur. Une relecture qui échoue
 * garde la ligne du même jour, suivie de « lu à HH:MM » (l'heure de sa dernière lecture réussie) ; sans aucune lecture réussie aujourd'hui, l'erreur.
 */
export function texteJour(jour) {
  if (!jour) return null;
  if (jour.ligne === null) return `aujourd'hui : compteur illisible — ${jour.echec ?? 'raison inconnue'}`;
  return jour.echec ? `${jour.ligne} · lu à ${new Date(jour.lu).toTimeString().slice(0, 5)}` : jour.ligne;
}
