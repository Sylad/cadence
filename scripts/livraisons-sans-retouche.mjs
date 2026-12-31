#!/usr/bin/env node
// L886 — Taux de livraisons intégrées sans retouche, mesuré sur l'usage réel (docs/mesures/livraisons-sans-retouche.md).
//   node scripts/livraisons-sans-retouche.mjs [<dépôt>…] [--runs <dossier>] [--jours 30] [--depuis AAAA-MM-JJ] [--jusqu-a AAAA-MM-JJ]
//        [--csv <fichier>] [--json] [--maintenant ISO]
// Sans modèle : lit git (`git log`, dates de commit = dates d'intégration) et le plan natif (.cadence/raf.yaml et .cadence/archive/*.yaml)
// de chaque dépôt, plus, s'il existe, le dossier des états de cadence run (`<parent du dépôt>/.cadence-run/<dépôt>-<id>.json`) pour le mode.
// Sortie : le CSV (une ligne par lot livré) sur la sortie standard ou dans --csv, puis le résumé par projet et par mode.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { gitSpawnSync } from './git-tampon.mjs';
import { depotPrincipal, lecteurPrincipal } from './runs-du-lot.mjs';
import { lotsDuRun } from './fournee-run.mjs';

export const JOURS = 30;
/** Deux commits du lot intégrés à moins de 5 min d'écart appartiennent à la même intégration (un run rebase et intègre ses commits d'un bloc). */
export const MEME_INTEGRATION_MS = 5 * 60_000;
/** Un fichier touché par plus de cette part des commits de code est commun (package.json, src/cli.ts…) : il ne fait pas la zone d'un lot. */
export const PART_COMMUNE = 0.02;
/** Fichiers de suivi, jamais dans la zone d'un lot : plan, registre, changelog, Nouveautés, ligne de base, manifeste et verrou de dépendances
 * (une montée de version ou une page ajoutée à `files` n'est pas une retouche du lot qui avait écrit la ligne voisine). */
const SUIVI = [/^\.cadence\//, /^changelog\.d\//, /^CHANGELOG\.md$/, /^docs\/nouveautes\//, /^qualite-baseline\.json$/, /(^|\/)package(-lock)?\.json$/];
export const estSuivi = (f) => SUIVI.some((re) => re.test(f));

const TYPES_HORS_CODE = new Set(['plan', 'registre']);
const RE_SUJET = /^(\w+)(?:\(([^)]*)\))?!?\s*:/;
const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Type conventionnel du sujet (« fix », « feat », « plan »…), en minuscules ; '' sans préfixe. */
export const typeDuSujet = (sujet) => (RE_SUJET.exec(sujet)?.[1] ?? '').toLowerCase();
export const estCorrectif = (sujet) => ['fix', 'revert'].includes(typeDuSujet(sujet)) || /^revert\b/i.test(sujet);

/** Lots cités par un commit : ceux de la portée (`fix(L12, L13): …`) et les sous-tâches citées (`(L12/t1)`), sans doublon. */
export function lotsDuSujet(sujet, prefixe = 'L') {
  const p = echapper(prefixe), ids = new Set();
  const portee = RE_SUJET.exec(sujet)?.[2] ?? '';
  for (const m of portee.matchAll(new RegExp(`\\b${p}\\d+\\b`, 'g'))) ids.add(m[0]);
  for (const m of sujet.matchAll(new RegExp(`\\b(${p}\\d+)\\/t\\d+\\b`, 'g'))) ids.add(m[1]);
  return [...ids];
}

/** Un plan cite le lot `id` dans un texte (titre, but, note) : mot entier, pas L12 dans L123. */
export const cite = (texte, id) => new RegExp(`(^|[^\\p{L}\\p{N}])${echapper(id)}(?![\\p{N}])`, 'u').test(String(texte ?? ''));

/** Revue non conforme notée par un commit de plan qui cite le lot. */
export const RE_NON_CONFORME = /non[ -]conforme|non[ -]compliant|revue \(\d+ corrections?\)/i;

/** Commits du dépôt, du plus ancien au plus récent : sha, date d'intégration (date de commit), sujet, fichiers. */
export function lireCommits(repo) {
  const r = gitSpawnSync(['log', '--no-merges', '--reverse', '--format=%x1e%H%x1f%cI%x1f%s', '--name-only'], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`git log dans ${repo} : ${(r.stderr || '').trim() || `code ${r.status}`}`);
  return analyserLog(r.stdout);
}

export function analyserLog(sortie) {
  return sortie.split('\x1e').filter((b) => b.trim()).map((bloc) => {
    const [tete, ...reste] = bloc.split('\n');
    const [sha, date, sujet] = tete.split('\x1f');
    return { sha, t: Date.parse(date), date, sujet, fichiers: reste.map((l) => l.trim()).filter(Boolean) };
  });
}

/** Plages de lignes du parent qu'un commit modifie ou retire (diff -U0), par chemin dans le parent ; les ajouts purs n'en ont pas. */
export function plagesModifiees(diff) {
  const plages = new Map();
  let chemin = null;
  for (const l of diff.split('\n')) {
    if (l.startsWith('--- ')) { chemin = l === '--- /dev/null' ? null : l.slice(4).replace(/^"?a\//, '').replace(/"$/, ''); continue; }
    const m = chemin && /^@@ -(\d+)(?:,(\d+))? \+/.exec(l);
    if (!m) continue;
    const debut = Number(m[1]), n = m[2] === undefined ? 1 : Number(m[2]);
    if (n > 0) (plages.get(chemin) ?? plages.set(chemin, []).get(chemin)).push([debut, n]);
  }
  return plages;
}

/** Commits d'origine (git blame sur le parent) des lignes que `sha` modifie ou retire, fichiers de suivi exclus. */
export function originesGit(repo) {
  const git = (a) => gitSpawnSync(a, { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28 });
  return (sha) => {
    const d = git(['show', '-U0', '--no-color', '--no-ext-diff', '--format=', sha]);
    if (d.status !== 0) return new Set();
    const origines = new Set();
    for (const [chemin, plages] of plagesModifiees(d.stdout)) {
      if (estSuivi(chemin)) continue;
      const b = git(['blame', '--porcelain', ...plages.flatMap(([a, n]) => ['-L', `${a},+${n}`]), `${sha}^`, '--', chemin]);
      if (b.status !== 0) continue;
      for (const m of b.stdout.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) origines.add(m[1]);
    }
    return origines;
  };
}

/** Lots du plan natif : .cadence/raf.yaml et ses archives ; préfixe des identifiants. */
export function lirePlan(repo, fichier) {
  const principal = fichier ? resolve(repo, fichier) : join(repo, '.cadence', 'raf.yaml');
  if (!existsSync(principal)) throw new Error(`plan introuvable : ${principal} (seul le plan natif de raf est lu ; --plan <fichier> pour un autre chemin)`);
  const doc = parse(readFileSync(principal, 'utf8')) ?? {};
  const dossierArchive = join(dirname(principal), 'archive');
  const archives = existsSync(dossierArchive) ? readdirSync(dossierArchive).filter((f) => f.endsWith('.yaml')).sort().map((f) => join(dossierArchive, f)) : [];
  const lots = [...(doc.lots ?? [])];
  for (const a of archives) lots.push(...((parse(readFileSync(a, 'utf8')) ?? {}).lots ?? []));
  return { projet: typeof doc.project === 'string' && doc.project ? doc.project : basename(repo), prefixe: typeof doc.prefix === 'string' ? doc.prefix : 'L', lots };
}

/** États de cadence run du dépôt (`<dossier>/<dossier de lancement>-<id>.json`), illisibles écartés. */
export function lireRuns(dossier, repo) {
  if (!dossier || !existsSync(dossier)) return [];
  const principal = lecteurPrincipal(), cible = depotPrincipal(repo); // L1139 : runs lancés d'un worktree du dépôt compris
  return readdirSync(dossier).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try { return [JSON.parse(readFileSync(join(dossier, f), 'utf8'))]; } catch { return []; }
  }).filter((e) => e && principal(e) === cible && typeof e.lot === 'string');
}

/**
 * Mode de livraison d'un lot : le run intégré de cadence run (sinon le premier run du lot) dit léger ou complet ;
 * une revue « orchestré (vague …) » dit la vague v1 ; sinon « autre » (lead, session à la main).
 */
export function modeDuLot(lot, runs) {
  const siens = runs.filter((e) => lotsDuRun(e).includes(lot.id)).sort((a, b) => String(a.debut ?? a.id ?? '').localeCompare(String(b.debut ?? b.id ?? '')));
  const run = siens.find((e) => e.etat === 'integre') ?? siens[0];
  if (run?.mode === 'leger' || run?.mode === 'complet') return `run-${run.mode}`;
  const textes = [lot.review?.verdict, ...(lot.notes ?? []).map((n) => n?.text)].map((x) => String(x ?? ''));
  if (textes.some((x) => /orchestr[ée]+ \(vague /i.test(x))) return 'vague-v1';
  return 'autre';
}

/** Fichiers communs : touchés par plus de `part` des commits de code (au moins 3 commits). */
export function fichiersCommuns(commits, part = PART_COMMUNE) {
  const n = new Map();
  for (const c of commits) for (const f of new Set(c.fichiers)) n.set(f, (n.get(f) ?? 0) + 1);
  const seuil = Math.max(3, part * commits.length);
  return new Set([...n].filter(([, k]) => k > seuil).map(([f]) => f));
}

/** La première intégration d'un lot (commits triés) : le premier et ceux intégrés d'un bloc avec lui, chacun à moins de 5 min du précédent. */
export function premiereIntegration(siens) {
  const premiere = [siens[0]];
  for (const c of siens.slice(1)) {
    if (c.t - premiere.at(-1).t > MEME_INTEGRATION_MS) break;
    premiere.push(c);
  }
  return premiere;
}

/** Lots de suite de `id` : ceux qui l'ont en `after` ou le citent dans leur titre, leur but ou une note. */
export function lotsDeSuite(id, lots) {
  const textes = (s) => [s.title, s.goal, ...(s.notes ?? []).map((n) => n?.text)];
  const suit = (s) => (Array.isArray(s.after) && s.after.includes(id)) || textes(s).some((x) => cite(x, id));
  return new Set(lots.filter((s) => s?.id && s.id !== id && suit(s)).map((s) => s.id));
}

/** Ce qu'il faut à `mesurerLot` du dépôt entier : commits de code par lot, commits de plan, fichiers communs, origines en cache. */
function contexte({ prefixe, commits, origines, maintenant }) {
  const vus = commits.filter((c) => c.t <= maintenant); // --maintenant rejoue la mesure à une date passée : rien d'intégré après
  const code = vus.filter((c) => !TYPES_HORS_CODE.has(typeDuSujet(c.sujet)) && c.fichiers.some((f) => !estSuivi(f)));
  const parLot = new Map(), cache = new Map();
  for (const c of code) for (const id of lotsDuSujet(c.sujet, prefixe)) (parLot.get(id) ?? parLot.set(id, []).get(id)).push(c);
  return {
    code, parLot, communs: fichiersCommuns(code), plans: vus.filter((c) => TYPES_HORS_CODE.has(typeDuSujet(c.sujet))),
    originesDe: (c) => cache.get(c.sha) ?? cache.set(c.sha, origines(c.sha)).get(c.sha),
  };
}

/** Une ligne du CSV pour un lot livré dont `siens` sont les commits de code triés. */
function mesurerLot(lot, siens, ctx, { projet, prefixe, lots, runs, fenetre, maintenant }) {
  const t0 = siens[0].t, fin = t0 + fenetre, premiere = premiereIntegration(siens);
  const ecrites = new Set(premiere.map((c) => c.sha)), fin0 = premiere.at(-1).t;
  const zone = new Set(premiere.flatMap((c) => c.fichiers).filter((f) => !estSuivi(f) && !ctx.communs.has(f)));
  const dansFenetre = (c) => c.t > fin0 && c.t <= fin && !ecrites.has(c.sha);
  const correctifs = siens.filter(dansFenetre);
  const suites = lotsDeSuite(lot.id, lots), deSuite = (c) => lotsDuSujet(c.sujet, prefixe).filter((id) => suites.has(id));
  const commitsSuites = ctx.code.filter((c) => dansFenetre(c) && c.fichiers.some((f) => zone.has(f)) && deSuite(c).length > 0);
  const lotsSuite = [...new Set(commitsSuites.flatMap(deSuite))];
  const comptes = new Set([...correctifs, ...commitsSuites].map((c) => c.sha));
  const retouchePar = (c) => [...ctx.originesDe(c)].some((o) => ecrites.has(o));
  const fixLignes = ctx.code.filter((c) => dansFenetre(c) && !comptes.has(c.sha) && estCorrectif(c.sujet) && retouchePar(c));
  const nonConformes = ctx.plans.filter((c) => c.t >= t0 && c.t <= fin && cite(c.sujet, lot.id) && RE_NON_CONFORME.test(c.sujet)).length;
  const retouches = [...correctifs, ...commitsSuites, ...fixLignes];
  return {
    projet, lot: lot.id, mode: modeDuLot(lot, runs), integre: new Date(t0).toISOString(), commits: premiere.length, zone: zone.size,
    correctifs: correctifs.length, lots_suite: lotsSuite.length, commits_suite: commitsSuites.length, fix_lignes: fixLignes.length,
    revues_non_conformes: nonConformes, fenetre_complete: maintenant >= fin, sans_retouche: retouches.length === 0,
    retouches: retouches.map((c) => c.sha.slice(0, 10)).join(' '), suites: lotsSuite.join(' '),
  };
}

/**
 * Mesure d'un dépôt. Un lot livré (status done, au moins un commit de code qui le cite) est « sans retouche » quand, dans les `jours`
 * suivant sa première intégration : aucun commit du lot intégré plus tard (correctif), aucun lot de suite (qui le cite ou l'a en `after`)
 * n'a de commit qui touche sa zone, et aucun commit fix/revert d'un autre lot ou sans lot ne modifie des lignes écrites par sa première
 * intégration (`origines` : commits d'origine des lignes qu'un commit modifie, git blame par défaut).
 * Zone : les fichiers touchés par la première intégration du lot, hors fichiers de suivi et fichiers communs.
 */
export function mesurer({ projet, prefixe, lots, commits, origines, runs = [], jours = JOURS, maintenant = Date.now(), depuis, jusqua }) {
  const ctx = contexte({ prefixe, commits, origines, maintenant });
  const params = { projet, prefixe, lots, runs, fenetre: jours * 86_400_000, maintenant };
  return lots.flatMap((lot) => {
    if (lot?.status !== 'done' || typeof lot.id !== 'string') return [];
    const siens = (ctx.parLot.get(lot.id) ?? []).slice().sort((a, b) => a.t - b.t);
    if (!siens.length || (depuis && siens[0].t < depuis) || (jusqua && siens[0].t >= jusqua)) return [];
    return [mesurerLot(lot, siens, ctx, params)];
  });
}

export const COLONNES = [
  'projet', 'lot', 'mode', 'integre', 'commits', 'zone', 'correctifs', 'lots_suite', 'commits_suite', 'fix_lignes', 'revues_non_conformes',
  'fenetre_complete', 'sans_retouche', 'retouches', 'suites',
];
const champ = (v) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const enCsv = (lignes) => [COLONNES.join(','), ...lignes.map((l) => COLONNES.map((k) => champ(l[k])).join(','))].join('\n') + '\n';

/** « tous » après les autres, sinon ordre alphabétique. */
const ordre = (a, b) => (a === 'tous') - (b === 'tous') || a.localeCompare(b);

/** Résumé par projet et par mode, sur les lots dont la fenêtre est complète (les autres sont comptés à part). */
export function resumer(lignes) {
  const groupes = new Map();
  const ajouter = (cle, l) => {
    const g = groupes.get(cle) ?? groupes.set(cle, { lots: 0, sans: 0, enCours: 0, correctifs: 0, suites: 0, fixLignes: 0 }).get(cle);
    if (!l.fenetre_complete) {
      g.enCours++;
      return;
    }
    g.lots++;
    g.sans += l.sans_retouche ? 1 : 0;
    g.correctifs += l.correctifs ? 1 : 0;
    g.suites += l.commits_suite ? 1 : 0;
    g.fixLignes += l.fix_lignes ? 1 : 0;
  };
  for (const l of lignes) { ajouter(`${l.projet}\t${l.mode}`, l); ajouter(`${l.projet}\ttous`, l); ajouter(`tous\ttous`, l); }
  return [...groupes].map(([cle, g]) => { const [projet, mode] = cle.split('\t'); return { projet, mode, ...g, taux: g.lots ? g.sans / g.lots : null }; })
    .sort((a, b) => ordre(a.projet, b.projet) || ordre(a.mode, b.mode));
}

const pct = (x) => (x === null ? '—' : `${Math.round(x * 100)} %`);
export function texteResume(resume, jours = JOURS) {
  const t = [`Livraisons intégrées sans retouche à ${jours} jours (lots à fenêtre complète ; « en cours » : fenêtre pas encore close)`, ''];
  t.push(['projet', 'mode', 'lots', 'sans retouche', 'taux', 'avec correctif', 'avec suite', 'avec fix de ses lignes', 'en cours'].join(' | '));
  for (const g of resume) t.push([g.projet, g.mode, g.lots, g.sans, pct(g.taux), g.correctifs, g.suites, g.fixLignes, g.enCours].join(' | '));
  return t.join('\n') + '\n';
}

/** Options à valeur : nom → [clé, conversion]. */
const A_VALEUR = {
  '--runs': ['runs', String], '--plan': ['plan', String], '--csv': ['csv', String], '--jours': ['jours', Number],
  '--depuis': ['depuis', Date.parse], '--jusqu-a': ['jusqua', Date.parse], '--maintenant': ['maintenant', Date.parse],
};

/** Lit la valeur de l'option à valeur `a` (argv[i + 1]) dans `o`. */
function valeur(o, a, x) {
  const [cle, conv] = A_VALEUR[a];
  if (x === undefined) throw new Error(`${a} attend une valeur`);
  o[cle] = conv(x);
  if (typeof o[cle] === 'number' && Number.isNaN(o[cle])) throw new Error(`${a} : valeur illisible « ${x} »`);
}

function options(argv) {
  const o = { depots: [], jours: JOURS, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (A_VALEUR[a]) valeur(o, a, argv[++i]);
    else if (a.startsWith('--')) throw new Error(`option inconnue : ${a}`);
    else o.depots.push(a);
  }
  if (o.jours <= 0) throw new Error('--jours attend un nombre de jours > 0');
  if (!o.depots.length) o.depots.push('.');
  if (o.plan && o.depots.length > 1) throw new Error('--plan ne vaut que pour un seul dépôt');
  return o;
}

export function principal(argv, ecrire = (s) => process.stdout.write(s)) {
  const o = options(argv);
  const lignes = o.depots.flatMap((d) => {
    const repo = resolve(d), plan = lirePlan(repo, o.plan);
    const runs = lireRuns(o.runs ? resolve(o.runs) : join(dirname(repo), '.cadence-run'), repo);
    const { jours, depuis, jusqua } = o;
    return mesurer({ ...plan, commits: lireCommits(repo), origines: originesGit(repo), runs, jours, maintenant: o.maintenant ?? Date.now(), depuis, jusqua });
  });
  const resume = resumer(lignes);
  if (o.json) { ecrire(JSON.stringify({ jours: o.jours, lignes, resume }, null, 2) + '\n'); return 0; }
  if (o.csv) writeFileSync(o.csv, enCsv(lignes)); else ecrire(enCsv(lignes) + '\n');
  ecrire(texteResume(resume, o.jours));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = principal(process.argv.slice(2)); } catch (e) { process.stderr.write(`livraisons-sans-retouche : ${e.message}\n`); process.exitCode = 2; }
}
