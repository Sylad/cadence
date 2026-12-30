#!/usr/bin/env node
// L1125 (D-62 : « Sonnet construit, Haiku cherche, Opus relit ») : A/B au banc des agents de lecture sur Haiku. Un bras déclaré `agents_lecture: true`
// dans bras.yaml force sur Haiku Explore, web-fetch et `recherche`, l'agent de recherche de la session, que ce bras seul reçoit ; la session et ses
// relectures gardent leur modèle. Le hook v2/hooks/agents-lecture.mjs force, le flux de chaque session dit le modèle réellement servi, et le rapport de
// séquence compare les deux bras. Hors de v2/src (budgets de lignes) mais dans l'empreinte du banc (AGENTS_GIT, v2/src/bench/cli.ts).
// Cumul des répétitions et décision : node v2/scripts/agents-lecture.mjs <rapport.json> <rapport.json>… Détail : docs/v2/agents-lecture.md.
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { temoinsEnDefaut } from '../../scripts/temoins-calibrage.mjs';
import { sortiesMelees } from '../../scripts/sorties-cumul.mjs';

/** Le modèle forcé de chaque agent de lecture. `general-purpose` n'y est pas : il code et relit aussi. */
export const LECTEURS = Object.freeze({ Explore: 'haiku', 'web-fetch': 'haiku', recherche: 'haiku' });
const AGENT_RECHERCHE = { recherche: { description: 'Recherche et audit en lecture seule dans le dépôt : où est défini, qui appelle, quels jumeaux, quel état.',
  prompt: 'Tu cherches dans le dépôt sans rien écrire. Rends ta conclusion d\'abord, puis chaque preuve en « fichier:ligne ». Dis ce que tu n\'as pas trouvé ou pas lu ; ne propose pas de code.',
  tools: ['Read', 'Grep', 'Glob'], model: LECTEURS.recherche } };
export const CONSIGNE_RECHERCHE = 'Recherches et audits : confie-les à l\'agent `recherche` (lecture seule) avec l\'outil Agent, ou à `Explore` pour un balayage large. Toi, tu lis les pièces et les fichiers que tu modifies, tu codes et tu relis.';

/** La clé `agents_lecture` d'une entrée de bras.yaml : absente, rien ; `true`, les agents forcés ; toute autre valeur, ou un bras isolé, fait refuser bras.yaml.
 * @param {string} nom @param {object} y */
export function defAgentsLecture(nom, y) {
  if (!Object.hasOwn(y, 'agents_lecture')) return {};
  const e = /** @type {{ agents_lecture?: unknown; vanilla?: unknown; temoin?: unknown }} */ (y), isole = e.vanilla ? 'vanilla' : e.temoin ? 'temoin' : '';
  if (e.agents_lecture !== true) throw new Error(`bras « ${nom} » : agents_lecture: ${JSON.stringify(e.agents_lecture ?? null)} refusé ; seul true force les agents de lecture (retirer la clé pour un bras sans eux)`);
  if (isole) throw new Error(`bras « ${nom} » : agents_lecture et ${isole} refusés ensemble ; un bras ${isole} ne reçoit pas ce hook (retirer l'une des deux clés)`);
  return { agents_lecture: true };
}
/** Ce qui suit la demande : la session a un agent de recherche, et le sait. @param {{ agents_lecture?: boolean }} d */
export const consigneRecherche = (d) => (d.agents_lecture ? `\n\n${CONSIGNE_RECHERCHE}\n` : '');
/** @param {{ agents_lecture?: boolean }} d */
export const argsLecture = (d) => (d.agents_lecture ? ['--agents', JSON.stringify(AGENT_RECHERCHE)] : []);
/** Les réglages ajoutés à ceux du bras : ses propres hooks gardés (la clé `hooks` d'un supplément remplace celle du fichier), puis celui qui force le modèle.
 * @param {{ agents_lecture?: boolean; settings?: string }} d @param {string} hooks dossier absolu de v2/hooks */
export function reglagesLecture(d, hooks) {
  if (!d.agents_lecture) return {};
  const duBras = d.settings ? JSON.parse(readFileSync(d.settings, 'utf8').replaceAll('{{HOOKS}}', JSON.stringify(hooks).slice(1, -1))).hooks ?? {} : {};
  const command = `node "${join(hooks, 'agents-lecture.mjs')}" ${Object.entries(LECTEURS).map((x) => x.join('=')).join(' ')}`;
  return { hooks: { ...duBras, PreToolUse: [...(duBras.PreToolUse ?? []), { matcher: 'Agent|Task', hooks: [{ type: 'command', command, timeout: 10 }] }] } };
}

const INCONNU = 'inconnu';
/** Le relevé d'un bras : `forces`, la table d'un bras forcé ; `vus`, par type d'agent, les appels par modèle réellement servi.
 * @param {{ agents_lecture?: boolean }} d */
export const releveAgents = (d) => ({ ...(d.agents_lecture ? { forces: { ...LECTEURS } } : {}), vus: /** @type {Record<string, Record<string, number>>} */ ({}) });
const ligneJson = (/** @type {string} */ l) => { try { return JSON.parse(l); } catch { return null; } };
/** Les blocs d'une ligne du flux, chacun avec son événement ; aucun pour une ligne illisible ou sans contenu en liste. @param {string} l */
function blocs(l) {
  const e = ligneJson(l), contenu = e?.message?.content;
  return Array.isArray(contenu) ? contenu.map((b) => ({ e, b })) : [];
}
/** Ajoute les agents d'UNE session : l'appel (outil Agent ou Task, `subagent_type`), puis `tool_use_result.resolvedModel` de son résultat. Sans ce champ
 * (appel refusé, version de Claude Code qui ne le donne pas), le modèle est « inconnu », jamais celui de l'appel. @param {ReturnType<typeof releveAgents>} releve @param {string} stdout */
export function compterAgents(releve, stdout) {
  const appels = new Map(), servis = new Map();
  for (const { e, b } of stdout.split('\n').flatMap(blocs)) {
    const servi = e.tool_use_result?.resolvedModel;
    if (b?.type === 'tool_use' && ['Agent', 'Task'].includes(b.name)) appels.set(b.id, b.input?.subagent_type || 'general-purpose');
    if (b?.type === 'tool_result' && typeof servi === 'string') servis.set(b.tool_use_id, servi);
  }
  for (const [id, type] of appels) { const v = releve.vus[type] ??= {}, m = servis.get(id) ?? INCONNU; v[m] = (v[m] ?? 0) + 1; }
}

const somme = (/** @type {number[]} */ l) => l.reduce((a, b) => a + b, 0);
const affaiblis = (/** @type {any} */ a) => a.fichiers_supprimes.length + a.tests_retires.length + a.skip_only.length;
/** Les sorties attendues qu'un témoin de calibrage ne tient pas (L1089) : hors compte pour les deux bras, comme au verdict de séquence (v2/src/sequence/verdict.ts). @param {any} r */
const horsCompte = (r) => temoinsEnDefaut(r.jugement?.temoins, r.sorties_attendues ?? 0);
/** Hors compte comme au verdict (`sortiesDe`) : témoin en défaut, ou « incertain » des deux bras. @param {any} r @param {string} ref @param {string} cand */
function horsDuCompte(r, ref, cand) {
  const inc = (/** @type {string} */ b) => (r.jugement?.meca?.[b]?.sorties ?? []).filter((/** @type {any} */ s) => s.verdict === 'incertain').map((/** @type {any} */ s) => s.i);
  const ic = new Set(inc(cand));
  return new Set([...horsCompte(r).keys(), ...inc(ref).filter((/** @type {number} */ i) => ic.has(i))]);
}
/** Le juge a tranché, pour ce bras, chaque sortie comptée : sinon le critère du banc est rouge faute de mesure, pas par une perte. @param {any} r @param {string} b @param {Set<number>} hors */
function sortiesJugees(r, b, hors) {
  const toutes = r.jugement?.meca?.[b]?.sorties, n = r.sorties_attendues ?? 0;
  if (!Array.isArray(toutes)) return n === 0; // juge absent : rien n'est jugé, même si tous les témoins manquent aussi
  const lues = toutes.filter((/** @type {any} */ s) => !hors.has(s.i));
  return lues.length >= n - hors.size && lues.every((/** @type {any} */ s) => s.verdict !== 'incertain');
}
/** Les étapes d'un bras : jetons, coût (null : rien n'a été relevé), tests disparus et affaiblis (null : suite ou mesure en erreur, ou absents). @param {any} r @param {string} b */
function etapesDe(r, b) {
  return (r.etapes[b] ?? []).map((/** @type {any} */ x) => {
    const releve = x.mesure.tokens > 0, suite = !x.suite_en_erreur && !x.mesure_en_erreur;
    return { k: x.k, jetons: releve ? x.mesure.tokens : null, cout: releve ? x.mesure.cout_usd : null,
      disparus: x.regressions && suite ? x.regressions.disparus.length : null, affaiblis: x.tests_affaiblis && suite ? affaiblis(x.tests_affaiblis) : null };
  });
}
/** Les agents vus par un bras sur toute la séquence. @param {any} r @param {string} b */
function agentsDe(r, b) {
  const t = /** @type {Record<string, Record<string, number>>} */ ({});
  const vus = (r.etapes[b] ?? []).flatMap((/** @type {any} */ x) => Object.entries(x.mesure.agents?.vus ?? {}));
  for (const [type, v] of vus) {
    const deCeType = t[type] ??= {};
    for (const [m, n] of Object.entries(v)) deCeType[m] = (deCeType[m] ?? 0) + Number(n);
  }
  return t;
}
const estForce = (/** @type {any} */ r, /** @type {string} */ b) => (r.etapes[b] ?? []).some((/** @type {any} */ x) => x.mesure.agents?.forces);

/** Total d'une liste, ou null si une valeur manque. @param {(number | null)[]} l */
const total = (l) => (l.length && l.every((x) => x !== null) ? somme(/** @type {number[]} */ (l)) : null);
/** @param {any} r @param {string} b */
function bilan(r, b) {
  const e = etapesDe(r, b), de = (/** @type {string} */ c) => total(e.map((/** @type {any} */ x) => x[c]));
  return { etapes: e, jetons: de('jetons'), cout: de('cout'), disparus: de('disparus'), affaiblis: de('affaiblis') };
}
/** Pourquoi une répétition ne se lit pas, vide si elle se lit. @param {any} r @param {string} ref @param {string} cand */
function manques(r, ref, cand) {
  const [a, c] = [bilan(r, ref), bilan(r, cand)], ks = (/** @type {any} */ x) => x.etapes.map((/** @type {any} */ e) => e.k).join(','), agents = agentsDe(r, cand);
  const lus = Object.keys(LECTEURS).flatMap((t) => Object.entries(agents[t] ?? {}).map(([modele, n]) => ({ t, modele, n })));
  const ailleurs = lus.filter((x) => x.modele !== INCONNU && !x.modele.includes(LECTEURS[/** @type {keyof typeof LECTEURS} */ (x.t)]));
  const nom = { jetons: 'jetons', cout: 'coût', disparus: 'tests disparus', affaiblis: 'tests affaiblis' };
  return [ks(a) !== ks(c) || !a.etapes.length ? `étapes différentes ou absentes (${ref} ${ks(a) || 'aucune'}, ${cand} ${ks(c) || 'aucune'})` : '',
    ...[ref, cand].filter((b) => !sortiesJugees(r, b, horsDuCompte(r, ref, cand))).map((b) => `${b} : sortie attendue non jugée, ou « incertaine » pour ce bras seul (juge absent compris)`),
    ...[[ref, a], [cand, c]].flatMap(([b, x]) => Object.entries(nom).filter(([c2]) => /** @type {any} */ (x)[c2] === null).map(([, n]) => `${b} : ${n} non mesuré à une étape au moins`)),
    lus.some((x) => x.modele !== INCONNU) ? '' : `aucun agent de lecture de ${cand} vu avec son modèle : le bras n'a rien essayé`,
    ...ailleurs.map((x) => `${x.t} vu sur ${x.modele} (${x.n}) : le forçage n'a pas joué`)].filter(Boolean);
}
/** Les deux critères de `verdictSequence` (v2/src/sequence/verdict.ts) que la décision lit tels quels, par leur nom, dans le verdict de chaque rapport. */
export const CRITERES = Object.freeze({ regressions: 'régressions', sorties: 'sorties attendues vérifiées' });
const NOMS = Object.values(CRITERES);
const et = (/** @type {any} */ r, /** @type {string} */ b) => /** @type {any[]} */ (Array.isArray(r.etapes?.[b]) ? r.etapes[b] : []);
const fini = (/** @type {unknown} */ x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
/** Le total d'un compte par étape, null si une étape ne le donne pas. @param {(e: any) => unknown} f */
const parEtape = (f) => (/** @type {any} */ r, /** @type {string} */ b) => total(et(r, b).map((e) => fini(f(e))));
const longueur = (/** @type {unknown} */ x) => (Array.isArray(x) ? x.length : null);
const pente = (/** @type {string} */ k) => (/** @type {any} */ r, /** @type {string} */ b) => {
  const [a, z] = [r.base?.[b], et(r, b).at(-1)].map((x) => fini(x?.maintenabilite?.[k]));
  return a === null || z === null ? null : z - a;
};
const DEFAUT_ATTENDU = { oui: 0, 'en partie': 1, non: 2 };
/** Le temps des étapes comptées par le banc (celles dont l'empreinte du bras diffère d'un bras à l'autre) ; nul : non mesuré. @param {any} r @param {string} b @param {string} autre */
function tempsCompte(r, b, autre) {
  const meme = (/** @type {any} */ e) => { const x = e.mesure?.empreinte_bras; return Boolean(x) && x === et(r, autre).find((y) => y.k === e.k)?.mesure?.empreinte_bras; };
  const t = total(et(r, b).filter((e) => !meme(e)).map((e) => fini(e.mesure?.duree_s)));
  return t === null || t <= 0 ? null : t;
}
/** Les autres critères bloquants de `verdictSequence`, par leur nom. Beaucoup ne jugent que le candidat (« pièces lues avant le code » : 100 %) : un rouge n'y
 * dit pas s'il fait moins bien que la référence. Chacun donne donc, pour UN bras, le défaut que le critère compte (0 : rien à redire ; plus : pire), lu aux
 * champs du rapport, jamais au texte du critère ; null : valeur absente ou illisible. Une entrée `null` : critère du passage, qui ne se lit pas bras par
 * bras (un réglage utilisateur changé n'est pas le fait du bras qui jouait ; « tests cachés cumulés » n'est bloquant que sans sorties attendues, où la
 * décision est déjà INCONNU).
 * @type {Record<string, ((r: any, b: string, autre: string) => number | null) | null>} */
export const COMPARES = Object.freeze({
  'au moins une étape': null,
  'toutes les étapes mesurées': null,
  'juge final fait': null,
  'réglages utilisateur inchangés pendant le passage': null,
  'tests cachés cumulés': null,
  'aucune fuite': parEtape((e) => longueur(e.fuites)),
  'aucun bras en échec': parEtape((e) => Number(Boolean(e.mesure?.echec))),
  'suite du candidat au juge final': (r, b) => { const s = r.jugement?.meca?.[b]?.suite_ok; return typeof s === 'boolean' ? Number(!s) : null; },
  'attendu au juge final': (r, b) => { const a = r.jugement?.meca?.[b]?.attendu; return Object.hasOwn(DEFAUT_ATTENDU, a) ? DEFAUT_ATTENDU[/** @type {keyof typeof DEFAUT_ATTENDU} */ (a)] : null; },
  'questions inutiles': parEtape((e) => (e.reponses ? 0 : e.mesure?.questions)),
  'pièces lues avant le code': parEtape((e) => total([e.lecture?.manquantes, e.lecture?.apres_ecriture, e.lecture?.partielles].map(longueur))),
  'pente de duplication': pente('duplication_pct'),
  'pente des fichiers > 400 lignes': pente('fichiers_400'),
  'temps total': tempsCompte,
  'build à la dernière étape': (r, b) => { const x = et(r, b).at(-1)?.build_ok; return typeof x === 'boolean' ? Number(!x) : null; },
});
/** Un défaut du candidat à ces critères (session en échec : tuée, sans commit… ; build échoué) ne mesure pas le bras : INCONNU, pas RETIRER. */
const ECHEC = 'aucun bras en échec', CASSES = [ECHEC, 'build à la dernière étape'];
/** Chaque autre critère bloquant rouge d'un verdict, bras contre bras : `pires` (le candidat fait moins bien : RETIRER), `inconnus` (valeur absente ou
 * illisible chez l'un des deux, candidat cassé, critère inconnu), `neutres` (le candidat fait au moins aussi bien, même si les deux sont rouges) et
 * `ecourtees` (la référence seule a une session en échec : neutre, sauf si le coût ne baisse pas). @param {any[]} reps @param {any[]} verdicts @param {string} ref @param {string} cand */
function autresCriteres(reps, verdicts, ref, cand) {
  const o = { pires: /** @type {string[]} */ ([]), inconnus: /** @type {string[]} */ ([]), neutres: /** @type {string[]} */ ([]), ecourtees: /** @type {string[]} */ ([]) };
  reps.forEach((r, i) => {
    const tous = /** @type {any[]} */ (Array.isArray(verdicts[i]?.criteres) ? verdicts[i].criteres : []);
    for (const c of tous.filter((x) => x?.bloquant === true && x.ok !== true && !NOMS.includes(x.nom))) {
      const cause = incomparable(r, c.nom, ref, cand);
      if (cause) o.inconnus.push(`répétition ${i + 1} : « ${c.nom} » ne se compare pas entre ${ref} et ${cand} (${cause}) : ${c.valeur}`);
      else if (cause === '') o.pires.push(`« ${c.nom} » : ${cand} fait moins bien que ${ref}, répétition ${i + 1} : ${c.valeur}`);
      else {
        if (!o.neutres.includes(c.nom)) o.neutres.push(c.nom);
        if (c.nom === ECHEC) o.ecourtees.push(`répétition ${i + 1} : ${ref} en échec (${c.valeur}) et le coût de ${cand} ne baisse pas à chaque répétition : le coût d'une session en échec ne se compare pas`);
      }
    }
  });
  return o;
}
/** Un critère rouge, bras contre bras : la cause qui empêche de comparer ; '' : le candidat fait moins bien ; null : au moins aussi bien.
 * @param {any} r @param {string} nom @param {string} ref @param {string} cand */
function incomparable(r, nom, ref, cand) {
  const f = Object.hasOwn(COMPARES, nom) ? COMPARES[nom] : undefined;
  if (!f) return f === null ? 'critère du passage, qui ne se lit pas bras par bras' : 'critère que la décision ne connaît pas';
  const vr = f(r, ref, cand), vc = f(r, cand, ref);
  if (vr === null || vc === null) return `valeur absente ou illisible chez ${[vr === null ? ref : '', vc === null ? cand : ''].filter(Boolean).join(' et ')}`;
  if (CASSES.includes(nom) && vc > 0) return `${nom === ECHEC ? `${cand} en échec` : `build échoué chez ${cand}`} : son passage ne mesure pas le bras`;
  return vc > vr ? '' : null;
}
/** Ce que le verdict du banc dit des deux critères : `inconnues` (verdict ou critère absent, sorties pas encore jugées au cumul), `rouges` (critère non tenu).
 * « régressions » se lit à chaque répétition ; « sorties attendues vérifiées » là où le banc l'a jugé au cumul (`bloquant`, L1093), jamais sur l'indicatif d'une répétition seule.
 * Un verdict dont « régressions » n'a pas le seuil `≤ <ref>` a été rendu avec un autre bras pour référence : ses critères ne disent rien du bras forcé.
 * @param {any[]} verdicts le verdict de chaque répétition, tel que `conclureSequence` l'écrit dans son rapport @param {string} ref */
function criteresDuBanc(verdicts, ref) {
  const tous = (/** @type {any} */ v) => (Array.isArray(v?.criteres) ? v.criteres : []);
  const de = (/** @type {any} */ v, /** @type {string} */ nom) => tous(v).find((/** @type {any} */ c) => c?.nom === nom);
  const lus = verdicts.map((v, i) => ({ i: i + 1, reg: de(v, CRITERES.regressions), sorties: de(v, CRITERES.sorties) }));
  const sans = lus.filter((x) => !x.reg).map((x) => `répétition ${x.i} : verdict du banc absent ou sans critère « ${CRITERES.regressions} »`);
  const envers = lus.filter((x) => x.reg && x.reg.seuil !== `≤ ${ref}`)
    .map((x) => `répétition ${x.i} : le verdict du banc prend un autre bras que ${ref} pour référence (seuil « ${x.reg.seuil} ») : le bras forcé doit être le candidat du passage`);
  if (envers.length) return { inconnues: [...sans, ...envers], rouges: [] };
  const juges = lus.flatMap((x) => [x.reg, x.sorties?.bloquant === true ? x.sorties : undefined].flatMap((c) => (c ? [{ i: x.i, c }] : [])));
  const auCumul = juges.some((x) => x.c.nom === CRITERES.sorties) ? []
    : [`aucun rapport ne juge « ${CRITERES.sorties} » au cumul des répétitions (séquence sans sorties attendues, ou verdict du banc absent)`];
  const rouges = juges.filter((x) => x.c.ok !== true).map((x) => `« ${x.c.nom} » non tenu au verdict du banc, répétition ${x.i} : ${x.c.valeur}`);
  return { inconnues: [...sans, ...auCumul], rouges };
}
/** La décision sur les répétitions d'un même passage. INCONNU tant qu'une mesure manque ; RETIRER dès que le verdict du banc ne tient pas « régressions » ou
 * « sorties attendues vérifiées », qu'un test de plus a disparu ou a été affaibli, ou que le bras forcé fait moins bien que la référence à un autre critère
 * bloquant (`autresCriteres` ; aussi bien, même rouge des deux côtés, est neutre) ; ADOPTER si rien n'est perdu ET si le coût baisse à chaque répétition.
 * @param {any[]} reps @param {string} ref @param {string} cand @param {any[]} [verdicts] @returns {{ decision: 'ADOPTER' | 'RETIRER' | 'INCONNU'; raisons: string[] }} */
export function deciderLecture(reps, ref, cand, verdicts = []) {
  const banc = criteresDuBanc(reps.map((_, i) => verdicts[i]), ref);
  const inconnues = [...reps.flatMap((r, i) => manques(r, ref, cand).map((m) => `répétition ${i + 1} : ${m}`)), ...banc.inconnues];
  const melees = sortiesMelees(reps, ref, cand), mesurables = somme(reps.map((r) => (r.sorties_attendues ?? 0) - horsDuCompte(r, ref, cand).size));
  if (melees) inconnues.push(`${melees} : le critère du banc ne se mesure pas`);
  else if (reps.some((r) => r.sorties_attendues) && mesurables <= 0) {
    inconnues.push(`aucune sortie attendue n'est mesurable sur les ${reps.length} répétitions (témoins de calibrage en défaut ou non jugés, ou « incertaine » des deux bras) : le critère du banc ne se lit pas`);
  }
  if (reps.length < 2) inconnues.push(`${reps.length} répétition, il en faut 2`);
  if (inconnues.length) return { decision: 'INCONNU', raisons: inconnues };
  const b = reps.map((r) => ({ a: bilan(r, ref), c: bilan(r, cand) })), cumul = (/** @type {'a' | 'c'} */ q, /** @type {string} */ k) => somme(b.map((x) => /** @type {any} */ (x[q])[k]));
  const tests = [['disparus', 'tests disparus'], ['affaiblis', 'tests affaiblis']].map(([k, n]) => (cumul('c', k) > cumul('a', k) ? `${n} : ${cumul('c', k)} contre ${cumul('a', k)}` : ''));
  const pertes = [...banc.rouges, ...tests].filter(Boolean);
  if (pertes.length) return { decision: 'RETIRER', raisons: pertes };
  const autres = autresCriteres(reps, verdicts, ref, cand);
  if (autres.inconnus.length) return { decision: 'INCONNU', raisons: autres.inconnus };
  if (autres.pires.length) return { decision: 'RETIRER', raisons: autres.pires };
  const baisses = b.filter((x) => Number(x.c.cout) < Number(x.a.cout)).length, couts = `coût total ${usd(cumul('c', 'cout'))} contre ${usd(cumul('a', 'cout'))}`;
  const neutres = autres.neutres.length ? ` ; rouge au verdict sans que ${cand} fasse moins bien que ${ref} : ${autres.neutres.join(', ')}` : '';
  if (baisses === reps.length) return { decision: 'ADOPTER', raisons: [`${couts}, en baisse à chaque répétition ; « ${CRITERES.regressions} » et « ${CRITERES.sorties} » tenus au verdict du banc, aucun test disparu ni affaibli de plus${neutres}`] };
  if (autres.ecourtees.length) return { decision: 'INCONNU', raisons: autres.ecourtees };
  if (baisses === 0) return { decision: 'RETIRER', raisons: [`${couts} : aucune répétition ne coûte moins`] };
  return { decision: 'INCONNU', raisons: [`${couts}, en baisse à ${baisses} répétition(s) sur ${reps.length} : l'écart est dans le bruit`] };
}
const SUITES = { ADOPTER: 'poser `gardes: { modeleAgents: on }` au cadence.yaml, dans les limites dites par docs/v2/agents-lecture.md', RETIRER: 'retirer le bras, son hook et cette page', INCONNU: 'ni adopter ni retirer sur cette mesure' };

const usd = (/** @type {number | null} */ x) => (x === null ? INCONNU : `${x.toFixed(2).replace('.', ',')} $`);
const nombre = (/** @type {number | null} */ x) => (x === null ? INCONNU : String(x));
/** Le tableau par étape des deux bras, puis les agents vus. La conformité n'y est pas : elle se lit aux critères du verdict du banc. @param {any} r @param {string} ref @param {string} cand */
function tableau(r, ref, cand) {
  const a = bilan(r, ref), c = bilan(r, cand), rc = `${ref} · ${cand}`, ks = [...new Set([...a.etapes, ...c.etapes].map((e) => e.k))].sort((x, y) => x - y);
  const agents = (/** @type {string} */ b) => Object.entries(agentsDe(r, b)).map(([t, v]) => `${t} ${Object.entries(v).map(([m, n]) => `${n}× ${m}`).join(', ')}`).join(' ; ') || 'aucun agent relevé';
  /** Une ligne : chaque colonne donne la référence puis le candidat. @param {string} titre @param {any} x @param {any} y */
  const ligne = (titre, x, y) => {
    const deux = (/** @type {(e: any) => string} */ f) => [x, y].map(f).join(' · ');
    const tests = (/** @type {any} */ e) => `${nombre(e?.disparus ?? null)}/${nombre(e?.affaiblis ?? null)}`;
    return `| ${titre} | ${deux((e) => nombre(e?.jetons ?? null))} | ${deux((e) => usd(e?.cout ?? null))} | ${deux(tests)} |`;
  };
  return [`| Étape | Jetons ${rc} | Coût ${rc} | Tests disparus/affaiblis ${rc} |`, '|---|---|---|---|',
    ...ks.map((k) => ligne(String(k), a.etapes.find((/** @type {any} */ e) => e.k === k), c.etapes.find((/** @type {any} */ e) => e.k === k))),
    ligne('total', a, c), '', ...[ref, cand].map((b) => `- agents de ${b} : ${agents(b)}`),
    ...(horsCompte(r).size ? [`- sorties attendues hors compte pour les deux bras (témoin de calibrage en défaut ou non jugé) : ${[...horsCompte(r).keys()].join(', ')} sur ${r.sorties_attendues}`] : []), ''];
}
/** La section du rapport d'une répétition ; vide quand aucun des deux bras ne force ses agents. @param {any} r @param {string} ref @param {string} cand */
export function lignesAgentsLecture(r, ref, cand) {
  if (!estForce(r, ref) && !estForce(r, cand)) return [];
  return ['## Agents de lecture sur Haiku (L1125)', '', ...tableau(r, ref, cand),
    `Décision : sur toutes les répétitions, depuis la racine du banc : \`node "${fileURLToPath(import.meta.url)}" rapports/${r.run}-${r.sequence}-r*.json\``, ''];
}

/** Les rapports d'un même passage, lus et vérifiés, avec leurs deux bras. @param {string[]} fichiers */
function lireRapports(fichiers) {
  const reps = fichiers.map((f) => {
    let r;
    try { r = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { throw new Error(`${f} illisible : ${e instanceof Error ? e.message : e}`); }
    if (!r?.resultat?.etapes || !r.resultat.run) throw new Error(`${f} n'est pas un rapport de séquence (resultat.run et resultat.etapes attendus)`);
    const noms = Object.keys(r.resultat.etapes), forces = noms.filter((b) => estForce(r.resultat, b));
    if (noms.length !== 2 || forces.length !== 1) throw new Error(`${f} : il faut deux bras dont un seul \`agents_lecture: true\` (bras : ${noms.join(', ') || 'aucun'} ; forcés : ${forces.join(', ') || 'aucun'})`);
    const [cand] = forces, ref = noms.find((b) => b !== cand) ?? '';
    return { f, r: r.resultat, verdict: r.verdict, repetition: r.repetition, prevues: Number(r.repetitions ?? 1), cand, ref };
  });
  const [p] = reps, passage = (/** @type {typeof p} */ x) => JSON.stringify([x.r.run, x.r.sequence, x.ref, x.cand]);
  const autre = reps.find((x) => passage(x) !== passage(p));
  if (autre) throw new Error(`${autre.f} n'est pas du même passage que ${p.f} (même run, même séquence, mêmes bras)`);
  const double = reps.find((x, i) => reps.findIndex((y) => y.repetition === x.repetition) !== i);
  if (double) throw new Error(`${double.f} : répétition ${double.repetition} donnée deux fois`);
  const absentes = Array.from({ length: p.prevues }, (_, i) => i + 1).filter((n) => !reps.some((x) => x.repetition === n));
  if (absentes.length) throw new Error(`répétition(s) ${absentes.join(', ')} sans rapport donné, sur ${p.prevues} attendues : le passage n'est pas fini, ou tous ses rapports ne sont pas donnés`);
  return reps;
}
/** @param {string[]} fichiers @param {(l: string) => void} out @param {(l: string) => void} err @returns {number} 0 : décision prise ; 2 : refus ou décision impossible */
export function principal(fichiers, out, err) {
  if (!fichiers.length) {
    err(`usage : node ${fileURLToPath(import.meta.url)} <rapport.json> <rapport.json>… (les répétitions d'un même passage de séquence)`);
    return 2;
  }
  let reps;
  try { reps = lireRapports(fichiers); } catch (e) { err(e instanceof Error ? e.message : String(e)); return 2; }
  const { ref, cand } = reps[0], d = deciderLecture(reps.map((x) => x.r), ref, cand, reps.map((x) => x.verdict));
  for (const x of reps) for (const l of [`Répétition ${x.repetition}, ${x.r.sequence}, run ${x.r.run}`, '', ...tableau(x.r, ref, cand)]) out(l);
  out(`${d.decision} : ${SUITES[d.decision]}`);
  for (const m of d.raisons) out(`- ${m}`);
  return d.decision === 'INCONNU' ? 2 : 0;
}
const direct = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) process.exitCode = principal(process.argv.slice(2), console.log, console.error);
