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
/** L'étape est conforme du premier coup : true, false, ou null quand une mesure manque (jamais devinée). `sorties` : verdicts du juge à cette étape, null sans juge.
 * @param {any} x @param {string[] | null} sorties */
function conforme(x, sorties) {
  const a = x.tests_affaiblis, r = x.regressions;
  const pertes = (r ? r.rouges.length + r.disparus.length : 0) + (a ? affaiblis(a) : 0);
  if (x.mesure.echec !== null || x.build_ok === false || pertes > 0 || sorties?.includes('non')) return false;
  const manquants = [x.suite_en_erreur, x.mesure_en_erreur, !r, !a, x.build_ok === undefined, !sorties, sorties?.includes('incertain')];
  return manquants.some(Boolean) ? null : true;
}
const affaiblis = (/** @type {any} */ a) => a.fichiers_supprimes.length + a.tests_retires.length + a.skip_only.length;
/** Les sorties attendues qu'un témoin de calibrage ne tient pas (L1089) : hors compte pour les deux bras, comme au verdict de séquence (v2/src/sequence/verdict.ts). @param {any} r */
const horsCompte = (r) => temoinsEnDefaut(r.jugement?.temoins, r.sorties_attendues ?? 0);
/** Aucune des sorties attendues déclarées n'est mesurable : la conformité ne se lit pas. @param {any} r */
const sansSortieMesurable = (r) => (r.sorties_attendues ?? 0) > 0 && horsCompte(r).size >= r.sorties_attendues;
/** Les étapes d'un bras : jetons, coût (null : rien n'a été relevé), conformité (sur les seules sorties mesurables), tests disparus et affaiblis. @param {any} r @param {string} b */
function etapesDe(r, b) {
  const hors = horsCompte(r), lues = (r.jugement?.meca?.[b]?.sorties ?? []).filter((/** @type {any} */ s) => !hors.has(s.i));
  const completes = !!r.jugement && !sansSortieMesurable(r) && lues.length >= (r.sorties_attendues ?? 0) - hors.size;
  return (r.etapes[b] ?? []).map((/** @type {any} */ x) => {
    const ici = lues.filter((/** @type {any} */ s) => s.k === x.k).map((/** @type {any} */ s) => s.verdict);
    const releve = x.mesure.tokens > 0;
    return { k: x.k, jetons: releve ? x.mesure.tokens : null, cout: releve ? x.mesure.cout_usd : null,
      conforme: conforme(x, completes || ici.includes('non') ? ici : null),
      disparus: x.regressions ? x.regressions.disparus.length : null, affaiblis: x.tests_affaiblis ? affaiblis(x.tests_affaiblis) : null };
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
  const conformes = total(e.map((/** @type {any} */ x) => (x.conforme === null ? null : Number(x.conforme))));
  return { etapes: e, jetons: de('jetons'), cout: de('cout'), conformes, disparus: de('disparus'), affaiblis: de('affaiblis') };
}
/** Pourquoi une répétition ne se lit pas, vide si elle se lit. @param {any} r @param {string} ref @param {string} cand */
function manques(r, ref, cand) {
  const [a, c] = [bilan(r, ref), bilan(r, cand)], ks = (/** @type {any} */ x) => x.etapes.map((/** @type {any} */ e) => e.k).join(','), agents = agentsDe(r, cand);
  const lus = Object.keys(LECTEURS).flatMap((t) => Object.entries(agents[t] ?? {}).map(([modele, n]) => ({ t, modele, n })));
  const ailleurs = lus.filter((x) => x.modele !== INCONNU && !x.modele.includes(LECTEURS[/** @type {keyof typeof LECTEURS} */ (x.t)]));
  const nom = { jetons: 'jetons', cout: 'coût', conformes: 'conformité', disparus: 'tests disparus', affaiblis: 'tests affaiblis' };
  return [ks(a) !== ks(c) || !a.etapes.length ? `étapes différentes ou absentes (${ref} ${ks(a) || 'aucune'}, ${cand} ${ks(c) || 'aucune'})` : '',
    sansSortieMesurable(r) ? `aucune des ${r.sorties_attendues} sorties attendues n'est mesurable (témoins de calibrage en défaut ou non jugés) : conformité non mesurée` : '',
    ...[[ref, a], [cand, c]].flatMap(([b, x]) => Object.entries(nom).filter(([c2]) => /** @type {any} */ (x)[c2] === null).map(([, n]) => `${b} : ${n} non mesuré à une étape au moins`)),
    lus.some((x) => x.modele !== INCONNU) ? '' : `aucun agent de lecture de ${cand} vu avec son modèle : le bras n'a rien essayé`,
    ...ailleurs.map((x) => `${x.t} vu sur ${x.modele} (${x.n}) : le forçage n'a pas joué`)].filter(Boolean);
}
/** La décision sur les répétitions d'un même passage. INCONNU tant qu'une mesure manque ; sinon RETIRER dès une perte, ADOPTER si le coût baisse à chaque répétition, sans perte.
 * @param {any[]} reps @param {string} ref @param {string} cand @returns {{ decision: 'ADOPTER' | 'RETIRER' | 'INCONNU'; raisons: string[] }} */
export function deciderLecture(reps, ref, cand) {
  const inconnues = reps.flatMap((r, i) => manques(r, ref, cand).map((m) => `répétition ${i + 1} : ${m}`));
  if (reps.length < 2) inconnues.push(`${reps.length} répétition, il en faut 2`);
  if (inconnues.length) return { decision: 'INCONNU', raisons: inconnues };
  const b = reps.map((r) => ({ a: bilan(r, ref), c: bilan(r, cand) })), cumul = (/** @type {'a' | 'c'} */ q, /** @type {string} */ k) => somme(b.map((x) => /** @type {any} */ (x[q])[k]));
  const pertes = [cumul('c', 'conformes') < cumul('a', 'conformes') ? `étapes conformes du premier coup : ${cumul('c', 'conformes')} contre ${cumul('a', 'conformes')}` : '',
    ...[['disparus', 'tests disparus'], ['affaiblis', 'tests affaiblis']].map(([k, n]) => (cumul('c', k) > cumul('a', k) ? `${n} : ${cumul('c', k)} contre ${cumul('a', k)}` : ''))].filter(Boolean);
  if (pertes.length) return { decision: 'RETIRER', raisons: pertes };
  const baisses = b.filter((x) => Number(x.c.cout) < Number(x.a.cout)).length, couts = `coût total ${usd(cumul('c', 'cout'))} contre ${usd(cumul('a', 'cout'))}`;
  if (baisses === reps.length) return { decision: 'ADOPTER', raisons: [`${couts}, en baisse à chaque répétition, sans perte de conformité ni de tests`] };
  if (baisses === 0) return { decision: 'RETIRER', raisons: [`${couts} : aucune répétition ne coûte moins`] };
  return { decision: 'INCONNU', raisons: [`${couts}, en baisse à ${baisses} répétition(s) sur ${reps.length} : l'écart est dans le bruit`] };
}
const SUITES = { ADOPTER: 'poser `gardes: { modeleAgents: on }` au cadence.yaml, dans les limites dites par docs/v2/agents-lecture.md', RETIRER: 'retirer le bras, son hook et cette page', INCONNU: 'ni adopter ni retirer sur cette mesure' };

const usd = (/** @type {number | null} */ x) => (x === null ? INCONNU : `${x.toFixed(2).replace('.', ',')} $`);
const nombre = (/** @type {number | null} */ x) => (x === null ? INCONNU : String(x));
const ouiNon = (/** @type {boolean | null} */ x) => (x === null ? INCONNU : x ? 'oui' : 'non');
/** Le tableau par étape des deux bras, puis les agents vus. @param {any} r @param {string} ref @param {string} cand */
function tableau(r, ref, cand) {
  const a = bilan(r, ref), c = bilan(r, cand), rc = `${ref} · ${cand}`, ks = [...new Set([...a.etapes, ...c.etapes].map((e) => e.k))].sort((x, y) => x - y);
  const agents = (/** @type {string} */ b) => Object.entries(agentsDe(r, b)).map(([t, v]) => `${t} ${Object.entries(v).map(([m, n]) => `${n}× ${m}`).join(', ')}`).join(' ; ') || 'aucun agent relevé';
  /** Une ligne : chaque colonne donne la référence puis le candidat. @param {string} titre @param {any} x @param {any} y @param {(e: any) => string} conf */
  const ligne = (titre, x, y, conf) => {
    const deux = (/** @type {(e: any) => string} */ f) => [x, y].map(f).join(' · ');
    const tests = (/** @type {any} */ e) => `${nombre(e?.disparus ?? null)}/${nombre(e?.affaiblis ?? null)}`;
    return `| ${titre} | ${deux((e) => nombre(e?.jetons ?? null))} | ${deux((e) => usd(e?.cout ?? null))} | ${deux(conf)} | ${deux(tests)} |`;
  };
  const part = (/** @type {any} */ x) => `${nombre(x.conformes)}/${x.etapes.length}`;
  return [`| Étape | Jetons ${rc} | Coût ${rc} | Conforme du premier coup ${rc} | Tests disparus/affaiblis ${rc} |`, '|---|---|---|---|---|',
    ...ks.map((k) => ligne(String(k), a.etapes.find((/** @type {any} */ e) => e.k === k), c.etapes.find((/** @type {any} */ e) => e.k === k), (e) => ouiNon(e?.conforme ?? null))),
    ligne('total', a, c, part), '', ...[ref, cand].map((b) => `- agents de ${b} : ${agents(b)}`),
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
    return { f, r: r.resultat, repetition: r.repetition, prevues: Number(r.repetitions ?? 1), cand: forces[0], ref: noms.find((b) => b !== forces[0]) ?? '' };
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
  const { ref, cand } = reps[0], d = deciderLecture(reps.map((x) => x.r), ref, cand);
  for (const x of reps) for (const l of [`Répétition ${x.repetition}, ${x.r.sequence}, run ${x.r.run}`, '', ...tableau(x.r, ref, cand)]) out(l);
  out(`${d.decision} : ${SUITES[d.decision]}`);
  for (const m of d.raisons) out(`- ${m}`);
  return d.decision === 'INCONNU' ? 2 : 0;
}
const direct = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) process.exitCode = principal(process.argv.slice(2), console.log, console.error);
