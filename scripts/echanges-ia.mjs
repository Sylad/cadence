// L1195 (D-97) : les échanges entre IA de cadence, structurés (docs/echanges-ia.md). Quatre formes, rien de propre à un dossier :
// (1) le brief de `cadence run --brief <fichier>` à champs fixes (but, criteres numérotés C1…Cn, fichiers, hors_perimetre, pieces), rendu en texte ;
// (2) le rapport de fin de la session, un bloc ```json``` au schéma versionné cadence.rapport/1, vérifié contre les critères du brief (ligne de fin du run) ;
// (3) la revue jetable du moteur (agent code-reviewer), un bloc ```json``` cadence.revue/1 : verdict et défauts, « majeur » seulement si le défaut est
//     introduit par le lot, en usage normal, et prouvé (commande rejouable et sa sortie) ; un « majeur » sans les trois est déclassé en mineur ;
// (4) la passe de correction reçoit les défauts majeurs tels quels (pièce = fichier de revue), et sa revue rend un `suivi` par id.
// JavaScript, comme scripts/options-run.mjs : v2 (budget de lignes R29) et src l'importent hors de leur rootDir.
import { readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parse } from 'yaml';
import { conforme, nonConforme } from './revue-cle.mjs';

export const SCHEMA_BRIEF = 'cadence.brief/1';
export const SCHEMA_RAPPORT = 'cadence.rapport/1';
export const SCHEMA_REVUE = 'cadence.revue/1';
/** L1133 : les défauts hors fiche d'une revue, écrits par le programme après elle, lus par l'intégration du moteur. */
const SCHEMA_SOUS_LOTS = 'cadence.sous-lots/1';
const MARQUEUR = '=== FINI ===';

const CHAMPS_BRIEF = ['but', 'criteres', 'fichiers', 'hors_perimetre', 'pieces'];
const LISTES_BRIEF = ['criteres', 'fichiers', 'hors_perimetre', 'pieces'];
const texte = (x) => typeof x === 'string' && x.trim() !== '';
const textes = (x) => Array.isArray(x) && x.every(texte);
const objet = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** Les écarts d'un brief à champs fixes ; vide : le brief est valide. Un champ inconnu est refusé (les champs sont fixes). */
export function ecartsBrief(b) {
  if (!objet(b)) return [`le brief n'est pas un objet aux champs ${CHAMPS_BRIEF.join(', ')}`];
  const e = Object.keys(b).filter((k) => k !== 'schema' && !CHAMPS_BRIEF.includes(k)).map((k) => `champ inconnu : ${k} (champs fixes : ${CHAMPS_BRIEF.join(', ')})`);
  if (b.schema !== undefined && b.schema !== SCHEMA_BRIEF) e.push(`schema ${JSON.stringify(b.schema)} : seul ${SCHEMA_BRIEF} est lu`);
  if (!texte(b.but)) e.push('but : un texte non vide');
  if (!textes(b.criteres) || !b.criteres.length) e.push('criteres : une liste non vide de textes, numérotés C1…Cn dans l\'ordre');
  for (const k of LISTES_BRIEF.slice(1)) if (b[k] !== undefined && !textes(b[k])) e.push(`${k} : une liste de textes non vides`);
  // un retour à la ligne dans un élément de liste fabriquerait une ligne « - C9 : … » que la lecture des critères prendrait pour un critère
  for (const k of LISTES_BRIEF) if (textes(b[k]) && b[k].some((x) => /[\r\n]/.test(x))) e.push(`${k} : un élément par ligne, sans retour à la ligne`);
  return e;
}

/** Les ids des critères d'un brief valide, dans l'ordre : C1…Cn. */
const idsCriteres = (b) => b.criteres.map((_, i) => `C${i + 1}`);
const TETE_BRIEF = `Brief (${SCHEMA_BRIEF})`;
const TETE_CRITERES = 'Critères d\'acceptation :';
const liste = (titre, l, vide) => (l?.length ? [`${titre} :`, ...l.map((x) => `- ${x}`)] : [`${titre} : ${vide}`]);

/**
 * Le texte de la demande d'un brief valide (ecartsBrief vide). Les lignes du but après la première sont décalées de deux espaces : aucune ne peut
 * passer pour une tête de section ni pour un critère. Les pièces sont jointes au run (--piece) et nommées par le brief envoyé ; leur liste est ici aussi.
 */
export function rendreBrief(b) {
  const [premiere, ...suite] = b.but.trim().split(/\r?\n/);
  return [TETE_BRIEF, '', `But : ${premiere}`, ...suite.map((l) => `  ${l}`), '', TETE_CRITERES, ...b.criteres.map((c, i) => `- C${i + 1} : ${c.trim()}`), '',
    ...liste('Fichiers', b.fichiers, 'non précisés'), '', ...liste('Hors périmètre', b.hors_perimetre, 'rien de précisé'), '',
    ...liste('Pièces (jointes au run)', b.pieces, 'aucune'), '', consigneRapport(idsCriteres(b))].join('\n');
}

/** La consigne du rapport de fin JSON ; `ids` : ce que `criteres` doit porter, un objet par id. */
export function consigneRapport(ids) {
  return `Rapport de fin (${SCHEMA_RAPPORT}) : dans le message qui commence par « ${MARQUEUR} », après ce que tu as vérifié et ce que tu n'as pas vérifié, `
    + `un bloc \`\`\`json\`\`\` à ce schéma, un objet par id (${ids.join(', ')}) dans \`criteres\` : `
    + `{"schema": "${SCHEMA_RAPPORT}", "criteres": [{"id": "${ids[0]}", "tenu": true, "preuve": {"commande": "<commande qu'un autre peut rejouer>", "sortie": "<sa sortie, extrait>"}}], `
    + '"tests_joues": [{"commande": "…", "sortie": "…"}], "non_verifie": ["…"], "hors_lot": ["…"]}. '
    + '`tenu: true` exige la preuve (commande et sortie) ; un critère non tenu a `tenu: false` et dit pourquoi dans `preuve.sortie`.';
}

/** Les ids des critères d'une demande rendue par rendreBrief (vide pour toute autre demande) : la section des critères, lue jusqu'à sa ligne vide. */
export function criteresDeLaDemande(demande) {
  const l = String(demande ?? '').split('\n');
  if (l[0] !== TETE_BRIEF) return [];
  const i = l.indexOf(TETE_CRITERES), ids = [];
  for (let j = i + 1; i > 0 && j < l.length && l[j] !== ''; j++) {
    const m = /^- (C\d+) : /.exec(l[j]);
    if (m) ids.push(m[1]);
  }
  return ids;
}

/**
 * La ligne qui nomme une demande dans une liste (`cadence run --liste`, la salle) : pour un brief, sa ligne « But : … » (la première ligne, la tête
 * du schéma, est la même pour tous les briefs : revue L1195, D2) ; pour toute autre demande, sa première ligne.
 */
export function titreDemande(demande) {
  const l = String(demande ?? '').split('\n');
  return (l[0] === TETE_BRIEF ? l.find((x) => x.startsWith('But : ')) : undefined) ?? l[0];
}

/** Les blocs ```json``` d'un texte, lus, qui portent `schema` ; le dernier compte (une citation plus haut ne remplace pas la réponse). Un bloc illisible : `{ illisible }`. */
export function dernierBloc(t, schema) {
  const blocs = [...String(t ?? '').matchAll(/^```json[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm)].map((m) => m[1]);
  let trouve = null;
  for (const b of blocs) {
    if (!b.includes(schema)) continue;
    try {
      const j = JSON.parse(b);
      if (objet(j) && j.schema === schema) trouve = { json: j };
    } catch (e) {
      trouve = { illisible: `${schema} : JSON illisible (${e.message.split('\n')[0]})` };
    }
  }
  return trouve;
}

const preuveTenue = (p) => objet(p) && texte(p.commande) && texte(p.sortie);

/** Les écarts du bloc `criteres` d'un rapport, et les ids tenus et non tenus. `attendus` vide : seule la forme est vérifiée. */
function ecartsCriteres(criteres, attendus) {
  const e = [], vus = new Set(), tenus = [], nonTenus = [];
  for (const c of criteres) {
    if (!objet(c) || !texte(c.id) || typeof c.tenu !== 'boolean') { e.push(`critère sans id ou sans tenu booléen : ${JSON.stringify(c).slice(0, 80)}`); continue; }
    if (vus.has(c.id)) { e.push(`${c.id} donné deux fois`); continue; }
    vus.add(c.id);
    if (attendus.length && !attendus.includes(c.id)) e.push(`${c.id} n'est pas un critère du brief`);
    else if (c.tenu && !preuveTenue(c.preuve)) e.push(`${c.id} tenu sans preuve (commande et sortie)`);
    else (c.tenu ? tenus : nonTenus).push(c.id);
  }
  e.push(...attendus.filter((id) => !vus.has(id)).map((id) => `${id} absent`));
  return { e, tenus, nonTenus };
}

/** Les écarts d'un rapport JSON lu, et les ids tenus et non tenus. */
export function verifierRapport(j, attendus = []) {
  const e = [];
  if (!Array.isArray(j.criteres)) return { ecarts: ['criteres : une liste'], tenus: [], nonTenus: [] };
  const c = ecartsCriteres(j.criteres, attendus);
  e.push(...c.e);
  if (j.tests_joues !== undefined && !(Array.isArray(j.tests_joues) && j.tests_joues.every((t) => objet(t) && texte(t.commande)))) e.push('tests_joues : une liste de {commande, sortie}');
  for (const k of ['non_verifie', 'hors_lot']) if (j[k] !== undefined && !(Array.isArray(j[k]) && j[k].every((x) => typeof x === 'string'))) e.push(`${k} : une liste de textes`);
  return { ecarts: e, tenus: c.tenus, nonTenus: c.nonTenus };
}

/**
 * La note de la ligne de fin du run sur le rapport JSON : vide quand la demande n'est pas un brief et que le rapport n'a pas de bloc ; sinon le compte
 * des critères tenus, ou ce qui manque. Le programme ne juge pas le travail : il dit si le rapport tient sa forme et ce qu'il affirme.
 */
export function ligneRapportJson(demande, rapport) {
  const attendus = criteresDeLaDemande(demande), b = dernierBloc(rapport, SCHEMA_RAPPORT);
  if (!b) return attendus.length ? `rapport JSON absent (${SCHEMA_RAPPORT}, ${attendus.length} critères au brief)` : '';
  if (b.illisible) return `rapport ${b.illisible}`;
  const v = verifierRapport(b.json, attendus);
  if (v.ecarts.length) return `rapport JSON à reprendre : ${v.ecarts.slice(0, 4).join(' ; ')}${v.ecarts.length > 4 ? ` (+${v.ecarts.length - 4})` : ''}`;
  const total = v.tenus.length + v.nonTenus.length;
  return `rapport JSON : ${v.tenus.length}/${total} critères tenus${v.nonTenus.length ? ` (non tenus : ${v.nonTenus.join(', ')})` : ''}`;
}

/** Pourquoi un défaut marqué majeur ne l'est pas (les trois : introduit par le lot, usage normal, preuve et sortie), ou null s'il l'est. */
export function pourquoiPasMajeur(d) {
  const manque = [...(d.introduit_par_le_lot !== true ? ['pas introduit par le lot'] : []), ...(d.usage_normal !== true ? ['hors usage normal'] : []),
    ...(!texte(d.preuve) || !texte(d.sortie) ? ['sans preuve rejouable et sa sortie'] : [])];
  return manque.length ? manque.join(', ') : null;
}

const VERDICTS = ['conforme', 'non conforme', 'indécis'];

/**
 * L1133 : ce que vaut un majeur prouvé marqué `hors_fiche: true` (un cas que ni la fiche du lot ni ses critères n'écrivent) : `sous-lot`, ou pourquoi il
 * reste bloquant ; null quand le champ n'est pas le booléen vrai. Sans fiche au commit relu, rien ne dit ce qui est dehors ; l'id d'un majeur de la
 * revue précédente est un point déjà demandé à la correction.
 */
function sortDuHorsFiche(d, precedents, fiches) {
  if (d.hors_fiche !== true) return null;
  if (!fiches.length) return 'le lot n\'a pas de fiche prête au commit relu';
  return precedents.includes(d.id) ? 'id d\'un majeur de la revue précédente' : 'sous-lot';
}

/** Les défauts annoncés majeurs, triés : gardés (`majeurs`), déclassés en mineur, hors fiche (`sousLots`) ; `bloquants` : les `hors_fiche` non crus. */
function trierMajeurs(annonces, precedents, fiches) {
  const majeurs = [], declasses = [], sousLots = [], bloquants = [];
  for (const d of annonces) {
    const pourquoi = pourquoiPasMajeur(d), sort = pourquoi ? null : sortDuHorsFiche(d, precedents, fiches);
    if (pourquoi) declasses.push({ id: d.id, pourquoi });
    else (sort === 'sous-lot' ? sousLots : majeurs).push(d);
    if (sort && sort !== 'sous-lot') bloquants.push({ id: d.id, pourquoi: sort });
  }
  return { majeurs, declasses, sousLots, bloquants };
}

/**
 * Une revue JSON lue : défauts (forme), majeurs gardés, déclassés, ids repris de la revue précédente ; `ecarts` non vide : la revue n'est pas lisible.
 * L1133 : `sousLots`, les majeurs hors de la fiche (`fiches` : celles du lot), qui ne rendent pas le lot non conforme ; `bloquants` : les `hors_fiche`
 * non crus, restés majeurs, et pourquoi.
 */
export function lireRevueJson(j, precedents = [], fiches = []) {
  if (!VERDICTS.includes(j.verdict)) return { ecarts: [`verdict ${JSON.stringify(j.verdict)} : ${VERDICTS.join(' | ')}`] };
  if (!Array.isArray(j.defauts)) return { ecarts: ['defauts : une liste (vide quand il n\'y en a pas)'] };
  const ecarts = [], ids = new Set(), annonces = [];
  for (const d of j.defauts) {
    if (!objet(d) || !texte(d.id) || !['majeur', 'mineur'].includes(d.classe)) { ecarts.push(`défaut sans id ou sans classe majeur|mineur : ${JSON.stringify(d).slice(0, 80)}`); continue; }
    if (ids.has(d.id)) { ecarts.push(`défaut ${d.id} donné deux fois`); continue; }
    ids.add(d.id);
    annonces.push(...(d.classe === 'majeur' ? [d] : []));
  }
  return { ecarts, ...trierMajeurs(annonces, precedents, fiches), repris: [...ids].filter((id) => precedents.includes(id)) };
}

/** Le suivi des défauts majeurs de la revue précédente (`attendus`) : corrigés (avec preuve), non corrigés, non vérifiés (absents, sans preuve, en double). */
export function lireSuivi(suivi, attendus) {
  const s = Array.isArray(suivi) ? suivi.filter(objet) : [], r = { corriges: [], nonCorriges: [], nonVerifies: [] };
  for (const id of attendus) {
    const l = s.filter((x) => x.id === id);
    if (l.length !== 1 || typeof l[0].corrige !== 'boolean') r.nonVerifies.push(id);
    else if (!l[0].corrige) r.nonCorriges.push(id);
    else (texte(l[0].preuve) && texte(l[0].sortie) ? r.corriges : r.nonVerifies).push(id);
  }
  return r;
}

/**
 * Les défauts majeurs d'une revue écrite (texte du fichier ou sortie de la session), tels quels, déclassés retirés ; [] sans bloc lisible. L1133 : ceux
 * que le programme a mis en sous-lot n'en sont pas (ni la correction ni la passe suivante ne les reprend).
 */
export function defautsMajeurs(t) {
  const b = dernierBloc(t, SCHEMA_REVUE);
  if (!b?.json) return [];
  const dehors = sousLotsDeRevue(t).map((d) => d.id);
  return (lireRevueJson(b.json).majeurs ?? []).filter((d) => !dehors.includes(d.id));
}

/**
 * L1133 : les défauts hors fiche d'une revue écrite, à mettre en sous-lots : ceux du bloc cadence.sous-lots/1, que seul le programme écrit (un
 * `hors_fiche` de la session n'y est que si le lot a une fiche).
 */
export function sousLotsDeRevue(t) {
  const d = dernierBloc(t, SCHEMA_SOUS_LOTS)?.json?.defauts;
  return Array.isArray(d) ? d.filter((x) => objet(x) && texte(x.id)) : [];
}

/** Le bloc des sous-lots, à écrire après `sortie`. Vide, il est écrit seulement pour qu'un bloc du même schéma cité par la session ne fasse pas foi. */
export function blocSousLots(defauts, sortie = '') {
  if (!defauts.length && !dernierBloc(sortie, SCHEMA_SOUS_LOTS)) return '';
  return `> défauts hors de la fiche du lot, à mettre en sous-lots (raf add --under) : ${defauts.map((d) => d.id).join(', ') || 'aucun'}\n`
    + `\`\`\`json\n${JSON.stringify({ schema: SCHEMA_SOUS_LOTS, defauts }, null, 2)}\n\`\`\`\n`;
}

/** Le verdict que le JSON impose, et pourquoi. */
function verdictJson(j, r, s) {
  if (r.majeurs.length) return `non conforme (revue JSON : majeur ${r.majeurs.map((d) => d.id).join(', ')})`;
  if (r.ecarts.length) return `indécis (revue JSON : ${r.ecarts.length} défaut(s) illisible(s), leur classe n'est pas sûre)`;
  if (s.nonCorriges.length) return `non conforme (revue JSON : ${s.nonCorriges.join(', ')} de la revue précédente non corrigé)`;
  if (s.nonVerifies.length) return `indécis (revue JSON : ${s.nonVerifies.join(', ')} de la revue précédente non vérifié)`;
  if (j.verdict === 'indécis') return 'indécis (revue JSON)';
  const notes = [...(r.sousLots.length ? [`${r.sousLots.map((d) => d.id).join(', ')} hors fiche, en sous-lot`] : []),
    ...(r.declasses.length ? [`${r.declasses.map((d) => d.id).join(', ')} déclassé en mineur`] : [])];
  return notes.length ? `conforme (revue JSON : ${notes.join(' ; ')})` : 'conforme (revue JSON)';
}

const genre = (v) => (nonConforme(v) ? 'n' : conforme(v) ? 'c' : 'i');
const derniereLigneVerdict = (t) => t.split('\n').map((x) => x.replace(/\*/g, '').trim()).filter((x) => x.startsWith('VERDICT:')).at(-1)?.slice(8).trim() ?? '';

/** Le résumé d'une revue JSON valide : défauts, majeurs, déclassés, suivi. */
function resumeRevue(j, r, s, attendus) {
  return [`${j.defauts.length} défaut(s)`, `majeurs : ${r.majeurs.map((d) => d.id).join(', ') || 'aucun'}`,
    ...(r.declasses.length ? [`déclassés en mineur : ${r.declasses.map((d) => `${d.id} (${d.pourquoi})`).join(' ; ')}`] : []),
    ...(r.sousLots.length ? [`hors fiche, en sous-lot : ${r.sousLots.map((d) => d.id).join(', ')}`] : []),
    ...(r.bloquants.length ? [`hors_fiche sans effet : ${r.bloquants.map((d) => `${d.id} (${d.pourquoi})`).join(' ; ')}`] : []),
    ...(attendus.length ? [`suivi de ${attendus.join(', ')} : corrigés ${s.corriges.join(', ') || 'aucun'}${s.nonCorriges.length ? `, non corrigés ${s.nonCorriges.join(', ')}` : ''}`
      + `${s.nonVerifies.length ? `, non vérifiés ${s.nonVerifies.join(', ')}` : ''}`] : []),
    ...(r.repris.length ? [`ids repris de la revue précédente pour un défaut neuf : ${r.repris.join(', ')}`] : []),
    ...(r.ecarts.length ? [`écarts : ${r.ecarts.join(' ; ')}`] : [])].join(' · ');
}

/**
 * Ce qu'ajouter à la sortie de la session de revue (`sortie`) : une ligne citée qui résume la revue JSON, puis une ligne VERDICT quand le verdict que
 * le JSON impose n'est pas du genre de la dernière ligne VERDICT de la sortie (conforme, non conforme, indécis). `precedente` : le texte de la revue
 * non conforme que cette passe reprend ; ses défauts majeurs doivent chacun avoir un `suivi`, sinon la revue ne peut pas être conforme.
 * L1133 : `fiches`, les fiches du lot au commit relu ; un majeur hors d'elles va au bloc cadence.sous-lots/1, pas au verdict.
 * Sans bloc lisible : rien quand la revue précédente n'avait pas de majeur JSON, sinon un verdict indécis (aucun id n'est vérifié).
 */
export function revueNormalisee(sortie, precedente = '', fiches = []) {
  const avant = defautsMajeurs(precedente), attendus = avant.map((d) => d.id), b = dernierBloc(sortie, SCHEMA_REVUE);
  const r = b?.json ? lireRevueJson(b.json, attendus, fiches) : null;
  if (!b || b.illisible || r.majeurs === undefined) {
    const pourquoi = !b ? `sans bloc ${SCHEMA_REVUE}` : b.illisible ?? `${SCHEMA_REVUE} illisible : ${r.ecarts.join(' ; ')}`;
    const vide = blocSousLots([], sortie);
    return attendus.length ? `\n> revue ${pourquoi}\n${blocOuverts(avant, [], 'indécis')}${vide}VERDICT: indécis (revue JSON absente : ${attendus.join(', ')} de la revue précédente non vérifié)\n`
      : b ? `\n> revue ${pourquoi} : verdict de la ligne VERDICT\n${vide}` : vide && `\n${vide}`;
  }
  const s = lireSuivi(b.json.suivi, attendus), v = verdictJson(b.json, r, s);
  const ouverts = avant.filter((d) => s.nonCorriges.includes(d.id) || s.nonVerifies.includes(d.id));
  const ligne = genre(v) === genre(derniereLigneVerdict(sortie)) && derniereLigneVerdict(sortie) ? '' : `VERDICT: ${v}\n`;
  return `\n> revue JSON (${SCHEMA_REVUE}) : ${resumeRevue(b.json, r, s, attendus)}\n${blocOuverts(ouverts, b.json.defauts, genreMot(v))}${blocSousLots(r.sousLots, sortie)}${ligne}`;
}

const genreMot = (v) => ({ n: 'non conforme', c: 'conforme', i: 'indécis' })[genre(v)];

/**
 * Revue L1195 (D1) : un majeur de la revue précédente resté ouvert (non corrigé, ou sans suivi prouvé) va dans `suivi`, pas dans `defauts` ; sans
 * ce bloc, la passe suivante ne le verrait plus (ni la correction ni la revue d'après). Le programme écrit donc, après la revue, un bloc
 * cadence.revue/1 qui le reprend tel quel, devant les défauts de la passe : c'est le dernier bloc du fichier, celui que lisent defautsMajeurs,
 * consigneCorrection et la revue suivante. Un défaut neuf de la passe qui reprend l'id d'un ouvert est renommé (<id>-n, <id>-n2…) : l'ouvert garde
 * son id, le neuf n'est pas perdu. Rien quand aucun majeur n'est resté ouvert.
 */
function blocOuverts(ouverts, defauts, verdict) {
  if (!ouverts.length) return '';
  const pris = new Set([...ouverts.map((d) => d.id), ...(Array.isArray(defauts) ? defauts : []).map((d) => (objet(d) ? d.id : undefined))]);
  const neufs = (Array.isArray(defauts) ? defauts : []).map((d) => {
    if (!objet(d) || !ouverts.some((o) => o.id === d.id)) return d;
    let k = 1;
    while (pris.has(`${d.id}-n${k > 1 ? k : ''}`)) k++;
    const id = `${d.id}-n${k > 1 ? k : ''}`;
    pris.add(id);
    return { ...d, id };
  });
  const j = { schema: SCHEMA_REVUE, verdict, defauts: [...ouverts, ...neufs], reprise: ouverts.map((d) => d.id) };
  return `> défauts majeurs de la revue précédente encore ouverts : ${ouverts.map((d) => d.id).join(', ')} ; repris par le programme ci-dessous, `
    + `avec les défauts de cette passe, pour la correction et la revue suivantes\n\`\`\`json\n${JSON.stringify(j, null, 2)}\n\`\`\`\n`;
}

/**
 * L1133 : la borne de la revue d'un lot qui a une fiche. La revue la lit, puis sépare ce que la fiche ou les critères du lot écrivent (bloquant) d'un cas
 * neuf qu'ils n'écrivent pas (sous-lot). Une régression, une perte de données et une faille restent bloquantes : aucune fiche n'a à les interdire.
 */
const consigneFiches = (fiches) => `Fiche du lot : ${fiches.map((f) => `\`${f}\``).join(', ')}. Lis-la en entier avant de juger (règles, gestes, données et états de données, `
  + 'hors-périmètre) : avec ce que le plan dit du lot (titre, notes, critères), elle borne la revue. Un défaut majeur sur un cas que ni la fiche ni le plan n\'écrivent (cas de bord neuf) '
  + 'porte en plus "hors_fiche": true : il part en sous-lot et ne rend pas le lot non conforme ; son "scenario" se suffit à lui-même, il sera le titre du sous-lot. '
  + 'Ne sont jamais hors fiche : une règle ou un état écrits et non tenus, un comportement existant que le lot casse, une perte de données, une faille de sécurité.';

/** La consigne JSON de la session de revue ; `attendus` : les ids majeurs de la revue précédente à vérifier un par un ; `fiches` : celles du lot (L1133). */
export function consigneRevue(attendus = [], fiches = []) {
  return [
    `Rends aussi ta revue en JSON (${SCHEMA_REVUE}), un bloc \`\`\`json\`\`\` juste avant la ligne VERDICT : {"schema": "${SCHEMA_REVUE}", "verdict": "conforme | non conforme | indécis", `
    + '"defauts": [{"id": "D1", "ou": "fichier:ligne", "introduit_par_le_lot": true, "usage_normal": true, "scenario": "…", "preuve": "<commande rejouable>", '
    + '"sortie": "<sa sortie>", "classe": "majeur | mineur"}]}.',
    'Un défaut est majeur seulement si les trois : introduit par le lot, en usage normal, prouvé par une commande rejouable et sa sortie. '
    + 'Sinon il est mineur : le programme déclasse un « majeur » qui ne les a pas, et un majeur rend la revue non conforme.',
    ...(fiches.length ? [consigneFiches(fiches)] : []),
    ...(attendus.length ? [`La revue précédente a ces défauts majeurs : ${attendus.join(', ')}. Vérifie chacun par son id : "suivi": [{"id": "${attendus[0]}", `
      + '"corrige": true, "preuve": "<commande rejouable>", "sortie": "<sa sortie>"}], un objet par id. Un id sans suivi, ou corrigé sans preuve, rend la revue '
      + 'indécise ; un défaut neuf prend un id que la revue précédente n\'a pas.'] : []),
  ].join('\n');
}

/** L'en-tête `sha:` d'un fichier de revue (scripts/revue-auto.mjs, src/lead/moteur-revues.ts), ou ''. */
const shaDeRevue = (t) => /^sha:\s*([0-9a-f]{7,40})\s*$/m.exec(t.split('\n---\n')[0])?.[1] ?? '';

/**
 * Le paragraphe du brief d'une passe de correction : pour chaque pièce qui est une revue au bloc cadence.revue/1, ses défauts majeurs tels quels
 * (les objets du JSON, inchangés) et l'id de chacun. Lu une fois, au lancement : le brief garde ce que la revue disait alors, son commit cité.
 */
export function consigneCorrection(pieces = []) {
  return pieces.map((p) => {
    let t = '';
    try { if (statSync(p).isFile()) t = readFileSync(p, 'utf8'); } catch { return ''; }
    const majeurs = defautsMajeurs(t);
    if (!majeurs.length) return '';
    const sha = shaDeRevue(t);
    return `Défauts majeurs à corriger (${SCHEMA_REVUE}, revue ${basename(p)}${sha ? ` au commit ${sha.slice(0, 9)}` : ''}), tels que la revue les a écrits ; `
      + `corrige chacun, la revue suivante vérifiera chaque id (${majeurs.map((d) => d.id).join(', ')}) :\n\`\`\`json\n${JSON.stringify(majeurs, null, 2)}\n\`\`\`\n`
      + `Dans ton rapport de fin, ${consigneRapport(majeurs.map((d) => d.id)).replace(/^Rapport de fin /, 'le bloc ')} Ici, tenu = corrigé.\n\n`;
  }).join('');
}

/** L'aide de --brief (AIDE_RUN, v2/src/run/cli.ts). */
export const AIDE_BRIEF = `  cadence run --brief <fichier.yaml|json> [options du lancement]   L1195 : la demande à champs fixes (but, criteres numérotés C1…Cn, fichiers,
           hors_perimetre, pieces jointes comme --piece) ; refusée avant tout worktree si un champ manque ou est inconnu ; la fin du run dit le rapport
           JSON (cadence.rapport/1) : critères tenus, ou ce qui manque (docs/echanges-ia.md)`;

/**
 * Les arguments de `cadence run` avec `--brief <fichier>` remplacé par la demande rendue et une option --piece par pièce du brief, ou le refus. Le fichier
 * est lu ici, une fois, avant --fond : le run détaché reçoit le texte, pas le chemin (un brief réécrit entre-temps ne change pas le run lancé).
 */
export function avecBrief(a, cwd) {
  const i = a.indexOf('--brief');
  if (i < 0) return { args: a };
  const f = a[i + 1], reste = [...a.slice(0, i), ...a.slice(i + 2)];
  if (!f || f.startsWith('-')) return { erreur: 'cadence run : --brief <fichier.yaml|json> : le fichier manque' };
  if (reste.includes('--brief')) return { erreur: 'cadence run : --brief une seule fois' };
  if (reste.includes('--reponse')) return { erreur: 'cadence run : --brief se donne au lancement ; un run repris garde sa demande' };
  const enTrop = reste.filter((x, j) => !x.startsWith('-') && !AVEC_VALEUR.has(reste[j - 1]));
  if (enTrop.length) return { erreur: `cadence run : --brief donne toute la demande ; mots en trop : ${enTrop.join(' ')}` };
  let b;
  try {
    b = parse(readFileSync(resolve(cwd, f), 'utf8'));
  } catch (e) {
    return { erreur: `cadence run : brief illisible : ${f} (${String(e.message).split('\n')[0]}) ; rien n'est lancé` };
  }
  const e = ecartsBrief(b);
  if (e.length) return { erreur: `cadence run : brief ${f} refusé, rien n'est lancé :\n${e.map((x) => `  ✗ ${x}`).join('\n')}` };
  return { args: [rendreBrief(b), ...reste, ...(b.pieces ?? []).flatMap((p) => ['--piece', p])] };
}
/** Les options de lancement qui prennent une valeur (scripts/options-run.mjs) : leur valeur n'est pas un mot de la demande. */
const AVEC_VALEUR = new Set(['--piece', '--taille', '--lot', '--avec', '--registre', '--modele', '--sans-spec']);
