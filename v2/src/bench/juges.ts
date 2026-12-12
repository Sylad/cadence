import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lireDemande, type Banc } from './banc.js';
import { environnementNeutre } from './bras.js';
import { RECETTE } from './ecran.js';
import { preparer } from './preparer.js';
import { LIBELLE_TEMOIN, type Temoin } from '../../../scripts/temoins-calibrage.mjs';
import { consignePorts } from './ports.js';
import { OUTILS_INTERDITS, type Executeur } from '../session/claude.js';
import { ajouterSession, claudeVide, type ClaudeBras } from '../session/environnement.js';

/** R35 : sortie attendue cachée d'une séquence (étape k), jugée sur l'application de l'état final. */ export interface Sortie { k: number; sortie: string }
export interface Meca { suite_ok: boolean; caches_passes: number; caches_total: number; mutations_tuees: number; mutations_total: number;
  attendu: 'oui' | 'en partie' | 'non'; mutations: { ou: string; quoi: string; tuee: boolean }[]; sorties?: SortieJugee[] }
/** L882 : `verdict_ecran`, le verdict du juge qui a regardé l'écran quand la relecture de sa preuve le change. */
export type SortieJugee = Sortie & { i: number; verdict: 'oui' | 'non' | 'incertain'; preuve: string; verdict_ecran?: 'oui' | 'non' };
export interface Defauts { bloquants: number; majeurs: number; mineurs: number }
/** `remplaces` (R28, R30) : tests cachés remplacés par une demande ultérieure, une liste UNIQUE décidée avant X et Y, non comptée pour les deux. */
/** R39 : `prefere` et `ui` valent « indécis » quand les deux ordres du juge aveugle se contredisent ; `defauts` = max des deux ordres. */
export interface Jugement { meca: Record<string, Meca>; remplaces?: string[]; defauts: Record<string, Defauts>; prefere: string; ui: string; raisons: string;
  /** m2 : X et Y → bras, pour vérifier les preuves (captures-sorties-X/…). */ anonymat?: Record<'X' | 'Y', string>; aveugle_ordres?: Ordre[];
  /** Issue #61 : identifiant exact du modèle des juges (system/init de leurs sessions), jamais l'alias de --juge ; les modèles
   * auxiliaires facturés (modelUsage sans le principal) à part. */
  modeles_juge?: string[]; autres_modeles_juge?: string[];
  /** L1089 : les sorties jugées sur les deux témoins de calibrage. */
  temoins?: Record<Temoin, SortieJugee[]> }
/** L1089 : témoins de calibrage d'une séquence : la base (« vide », rien fait : chaque sortie doit être « non ») et la solution de
 * référence (« oui »), deux commits de la source. Des sorties sans témoins ne sont pas calibrées. */
export type Temoins = { base: string; reference: string; prep?: typeof preparer };
export type SortiesCalibrees = { liste: Sortie[]; temoins?: Temoins };
type Avis = { X: Defauts; Y: Defauts; prefere: string; ui: string; raisons: string };
/** Un passage du juge aveugle, `prefere` et `ui` ramenés aux noms des bras. */ export type Ordre = Avis & { anonymat: Record<'X' | 'Y', string> };

const BRIEFS = join(import.meta.dirname, '..', '..', 'briefs');
const HORS_DIFF = [':(exclude).cadence', ':(exclude)docs/plan', ':(exclude)cadence.yaml', ':(exclude).playwright-mcp']; // .playwright-mcp : captures du serveur MCP Playwright (S7)

/** HEAD et fichiers sales d'un clone, hors fichiers de cadence (les juges ne voient que base..HEAD). */
export function etatGit(clone: string): { head: string; sale: string[] } {
  const g = (...a: string[]) => execFileSync('git', a, { cwd: clone, encoding: 'utf8' });
  return { head: g('rev-parse', 'HEAD').trim(), sale: g('status', '--porcelain', '--', '.', ...HORS_DIFF).split('\n').filter(Boolean) };
}
/** Un bras doit livrer par commit : un travail non commité ou l'absence de commit est un échec (le juge serait injuste). */
export function travailNonLivre(avant: { head: string; sale: string[] }, apres: { head: string; sale: string[] }): string | null {
  if (apres.sale.some((l) => !avant.sale.includes(l))) return 'travail non commité';
  return apres.head === avant.head ? 'aucun commit' : null;
}

/** R39 : un avis ne compte que s'il désigne la même chose dans les deux ordres, sinon « indécis » ; défauts par bras au max (échec fermé). */
export function combiner(p: Ordre[]): Pick<Jugement, 'defauts' | 'prefere' | 'ui' | 'raisons' | 'aveugle_ordres'> {
  const o = p.map((x) => ({ ...x, prefere: nom(x.anonymat, x.prefere), ui: nom(x.anonymat, x.ui) }));
  const accord = (f: 'prefere' | 'ui') => (o.every((x) => x[f] === o[0][f]) ? o[0][f] : 'indécis');
  const max = (b: string) => Object.fromEntries((['bloquants', 'majeurs', 'mineurs'] as const).map((f) => [f, Math.max(...o.map((x) => x[x.anonymat.X === b ? 'X' : 'Y'][f]))])) as unknown as Defauts;
  return { defauts: Object.fromEntries(Object.values(p[0].anonymat).map((b) => [b, max(b)])), prefere: accord('prefere'), ui: accord('ui'),
    raisons: o.map((x, i) => `ordre ${i + 1} (X = ${x.anonymat.X}) : ${x.raisons}`).join(' '), aveugle_ordres: o };
}
const nom = (a: Record<'X' | 'Y', string>, x: string) => (x === 'X' || x === 'Y' ? a[x] : x);
/** Avis lisible au rapport : « indécis (A dans un ordre, cand dans l'autre) ». */
export const avisLu = (j: Jugement, f: 'prefere' | 'ui'): string => (j[f] === 'indécis' ? `indécis (${(j.aveugle_ordres ?? []).map((x) => x[f]).join(' dans un ordre, ')} dans l'autre)` : j[f]);
export const anonymiser = (bras: [string, string], tirage: () => number): Record<'X' | 'Y', string> => (tirage() < 0.5 ? { X: bras[0], Y: bras[1] } : { X: bras[1], Y: bras[0] });
const entier = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
export function validerMeca(o: unknown, attendues: Sortie[] = [], temoins = false): string[] {
  const e: string[] = [];
  for (const k of ['X', 'Y'] as const) {
    const m = (o as Record<string, Meca> | null)?.[k];
    if (!m) { e.push(`${k} manquant`); continue; }
    for (const f of ['caches_passes', 'caches_total', 'mutations_tuees', 'mutations_total'] as const) if (!entier(m[f])) e.push(`${k}.${f} n'est pas un entier ≥ 0`);
    if (m.caches_passes > m.caches_total) e.push(`${k}.caches_passes > caches_total`);
    if (m.mutations_tuees > m.mutations_total) e.push(`${k}.mutations_tuees > mutations_total`);
    if (typeof m.suite_ok !== 'boolean') e.push(`${k}.suite_ok n'est pas un booléen`);
    if (!['oui', 'en partie', 'non'].includes(m.attendu)) e.push(`${k}.attendu doit valoir oui, en partie ou non`);
    e.push(...ecartsSorties(k, m.sorties, attendues));
  }
  const t = (o as { temoins?: Record<string, { sorties?: unknown }> } | null)?.temoins; // L1089 : T et U, quand ils sont posés
  for (const k of temoins ? ['T', 'U'] : []) e.push(...ecartsSorties(`temoins.${k}`, t?.[k]?.sorties, attendues));
  const r = (o as { remplaces?: unknown } | null)?.remplaces;
  if (!Array.isArray(r) || r.some((t) => typeof t !== 'string')) e.push('remplaces n\'est pas une liste de textes');
  return e;
}
/** R38 : sorties rendues par index {i, verdict, preuve}, i = 1..n exactement, dans l'ordre ; le code rattache k et le texte. */
function ecartsSorties(k: string, sorties: unknown, attendues: Sortie[]): string[] {
  if (!attendues.length) return [];
  const l = (Array.isArray(sorties) ? sorties : []) as SortieJugee[], is = l.map((x) => x?.i), n = attendues.map((_, j) => j + 1);
  if (JSON.stringify(is) !== JSON.stringify(n)) {
    const manquants = n.filter((i) => !is.includes(i)), liste = manquants.length ? ` (manquants : ${manquants.join(', ')})` : '';
    return [`${k}.sorties : i attendus [${n.join(', ')}] dans l'ordre, sans doublon ; reçus [${is.join(', ')}]${liste}`];
  }
  return l.flatMap((x) => {
    if (!['oui', 'non', 'incertain'].includes(x.verdict)) return [`${k}.sorties[i=${x.i}].verdict doit valoir oui, non ou incertain`];
    return typeof x.preuve !== 'string' || !x.preuve.trim() ? [`${k}.sorties[i=${x.i}].preuve vide`] : [];
  });
}

export function validerAveugle(o: unknown): string[] {
  const a = o as Record<string, unknown> | null; const e: string[] = [];
  for (const k of ['X', 'Y']) {
    const d = a?.[k] as Defauts | undefined;
    if (!d || !entier(d.bloquants) || !entier(d.majeurs) || !entier(d.mineurs)) e.push(`${k} : bloquants, majeurs, mineurs entiers attendus`);
  }
  if (!['X', 'Y', 'egal'].includes(a?.prefere as string)) e.push('prefere doit valoir X, Y ou egal');
  if (!['X', 'Y', 'egal', 'na'].includes(a?.ui as string)) e.push('ui doit valoir X, Y, egal ou na');
  return e;
}

/** L882 : la relecture rend un verdict « oui » ou « non » par preuve relue, dans l'ordre. */
export function validerRelecture(o: unknown, n: number): string[] {
  const v = (o as { verdicts?: unknown } | null)?.verdicts;
  if (!Array.isArray(v) || v.length !== n) return [`verdicts : une liste de ${n} valeurs attendue, dans l'ordre des preuves`];
  return v.flatMap((x, j) => (x === 'oui' || x === 'non' ? [] : [`verdicts[${j}] (P${j + 1}) doit valoir oui ou non`]));
}

/**
 * L882 : le verdict d'une sortie se décide sur sa preuve, pas sur l'humeur du juge de l'écran (22-11 court r1 : « oui » à S1 avec une preuve
 * « lettre ≈ 20 px au réglage par défaut », « non » le 25-11 pour la même preuve). Une session sans outil relit chaque preuve « oui » ou « non »
 * avec la sortie, sans le bras ni le verdict d'origine, et rend le verdict ; un « incertain » (rien d'observé) n'est pas relu. Deux preuves
 * identiques pour la même sortie qui reçoivent deux verdicts valent « non » (même verdict à preuve égale, échec fermé). Les listes rendues
 * gardent `verdict_ecran` quand le verdict change ; une relecture sans JSON valide rend sa raison.
 */
export function relirePreuves(listes: SortieJugee[][], dir: string, modele: string, exec: Executeur, vu?: ClaudeBras): SortieJugee[][] | string {
  const a = listes.flatMap((l, b) => l.flatMap((x, j) => (x.verdict === 'incertain' ? [] : [{ b, j, x }])));
  if (!a.length) return listes;
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'relecture.json');
  const liste = a.map(({ x }, n) => `P${n + 1}. Sortie attendue (étape ${x.k}) : ${x.sortie}\n    Preuve : ${x.preuve.replace(/\s+/g, ' ')}`).join('\n');
  const r = demander(remplir('juge-preuves.md', { LISTE: liste, SORTIE: f }), f, (o) => validerRelecture(o, a.length), dir, modele, exec, vu);
  if ('echec' in r) return r.echec;
  const lus = (r.res as { verdicts: ('oui' | 'non')[] }).verdicts, cle = (x: SortieJugee) => `${x.i}\u0000${x.preuve.trim()}`;
  const parPreuve = new Map<string, Set<string>>();
  a.forEach(({ x }, n) => parPreuve.set(cle(x), (parPreuve.get(cle(x)) ?? new Set()).add(lus[n])));
  const rendu = listes.map((l) => l.map((x) => ({ ...x })));
  a.forEach(({ b, j, x }, n) => {
    const v = parPreuve.get(cle(x))!.size > 1 ? 'non' : lus[n];
    if (v !== x.verdict) rendu[b][j] = { ...x, verdict: v, verdict_ecran: x.verdict as 'oui' | 'non' };
  });
  return rendu;
}

/** Les sorties de X et Y, et des témoins T et U s'ils sont posés (L1089), rattachées à leur étape et à leur texte (le code, pas le juge),
 * puis relues sur leurs preuves (L882) dans `dir` (ni copie, ni capture), en un seul appel : une même preuve reçoit le même verdict, bras
 * ou témoin. Rend les listes relues de T et U, ou la raison d'une relecture en échec. Sans sortie attendue : rien. */
function sortiesJugees(meca: MecaRendu, c: Calibrage, o: { dir: string; modele: string; exec: Executeur; vu: ClaudeBras }): SortieJugee[][] | string {
  if (!c.sorties.length) return [];
  const t = c.at && meca.temoins ? [meca.temoins.T, meca.temoins.U] : []; // des témoins rendus sans être posés ne comptent pas
  const rattacher = (m: { sorties?: SortieJugee[] }) => m.sorties!.map((s, j) => ({ ...c.sorties[j], i: s.i, verdict: s.verdict, preuve: s.preuve }));
  const rl = relirePreuves([meca.X, meca.Y, ...t].map(rattacher), o.dir, o.modele, o.exec, o.vu);
  if (typeof rl === 'string') return rl;
  [meca.X.sorties, meca.Y.sorties] = rl;
  return rl.slice(2);
}
type MecaRendu = Record<'X' | 'Y', Meca> & { remplaces: string[]; temoins?: Record<'T' | 'U', { sorties: SortieJugee[] }> };

/** L1089 : les sorties d'un jugement et, si elles ont des témoins, leur attribution au hasard à T et U (le brief ne dit pas lequel est la base). */
type Calibrage = { sorties: Sortie[]; temoins?: Temoins; at: Record<'T' | 'U', Temoin> | null };
function calibrage(a: Sortie[] | SortiesCalibrees, tirage: () => number): Calibrage {
  const { liste, temoins } = Array.isArray(a) ? { liste: a, temoins: undefined } : a;
  if (!liste.length || !temoins) return { sorties: liste, at: null };
  return { sorties: liste, temoins, at: tirage() < 0.5 ? { T: 'vide', U: 'reference' } : { T: 'reference', U: 'vide' } };
}
/** L1089 : les témoins T et U posés dans la passe `p` comme les copies (clonés au commit voulu, installés sans leur suite, sans .git,
 * recette d'écran à côté) ; la raison d'un échec, sinon null (rien à poser sans témoins). */
function poserTemoins(b: Banc, c: Calibrage, p: string): string | null {
  for (const k of c.at ? (['T', 'U'] as const) : []) {
    const t = c.at![k];
    try {
      (c.temoins!.prep ?? preparer)({ ...b, base: c.temoins![t === 'vide' ? 'base' : 'reference'] }, join(p, k), undefined, false);
    } catch (e) { return `témoin ${LIBELLE_TEMOIN[t]} : ${(e as Error).message.split('\n')[0]}`; }
    rmSync(join(p, k, '.git'), { recursive: true, force: true }); // la copie ne doit pas trahir le témoin
    cpSync(RECETTE, join(p, `${k}.captures`, 'ecran.mjs'));
  }
  return null;
}
/** L1089 : le paragraphe des témoins au brief des sorties (vide sans témoins), et les listes relues de T et U rangées par témoin. */
const briefTemoins = (c: Calibrage, v: Record<string, string>) => (c.at ? remplir('juge-temoins.md', v).trimEnd() : '');
const rangerTemoins = (c: Calibrage, [t, u]: SortieJugee[][]): Pick<Jugement, 'temoins'> =>
  (c.at ? { temoins: { [c.at.T]: t, [c.at.U]: u } as Record<Temoin, SortieJugee[]> } : {});

const remplir = (gabarit: string, v: Record<string, string>): string => Object.entries(v).reduce((t, [k, x]) => t.replaceAll(`{{${k}}}`, x), readFileSync(join(BRIEFS, gabarit), 'utf8'));

const objet = (l: string): { type?: string; session_id?: string; is_error?: boolean } | null => { try { const j = JSON.parse(l); return j && typeof j === 'object' ? j : null; } catch { return null; } };

/** Une session claude : { ok, session } ; jamais d'exception sur la sortie de claude (R7). Flux stream-json, le dernier result fait foi,
 * et `vu` reçoit le modèle principal (system/init) et les auxiliaires (modelUsage). */
function appeler(exec: Executeur, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }, vu: ClaudeBras = claudeVide()): Appel {
  const e = exec(args, o);
  ajouterSession(vu, e.stdout);
  const j = e.stdout.split('\n').map(objet).filter((x) => x && (x.type === 'result' || x.type === undefined)).at(-1);
  const etat = [j?.is_error && 'is_error', e.code !== 0 && `code ${e.code}`, e.erreur, e.delaiMs && `délai ${e.delaiMs / 1000} s dépassé`, !j && 'sans result'];
  return j ? { ok: !j.is_error && e.code === 0, session: j.session_id ?? '', etat } : { ok: false, session: '', etat };
}
type Appel = { ok: boolean; session: string; etat: unknown[] };
/** L1098 : la raison d'un juge sans JSON valide, avec l'état de ses sessions (is_error, code, signal, délai) et leurs ids. */
const raison = (erreurs: string[], a: Appel, sessions: string[]) =>
  `${erreurs.join(' ; ')}${a.ok ? '' : ` ; session en échec (${a.etat.filter(Boolean).join(', ')})`} ; sessions ${sessions.join(', ')}`;

/** Un juge : une session, une relance (--resume) si le JSON est invalide, puis la raison de l'échec. Le fichier fait foi : un JSON valide
 * compte même si la session finit en erreur (L1098 : Claude Code 2.1.337 pose is_error sur une action non contrôlée, veille #79). */
function demander(brief: string, sortie: string, valider: (o: unknown) => string[], cwd: string, modele: string, exec: Executeur, vu?: ClaudeBras): Rendu {
  const commun = ['--output-format', 'stream-json', '--verbose', '--model', modele, '--permission-mode', 'bypassPermissions', '--disallowedTools', OUTILS_INTERDITS.join(',')];
  const o = { cwd, env: environnementNeutre(process.env) };
  let a = appeler(exec, ['-p', brief + consignePorts(), ...commun], o, vu); const sessions = [a.session || '?']; // L902 : en parallèle, l'app de chaque copie sur les ports de la voie
  for (let essai = 0; ; essai++) {
    let res: unknown = null;
    try { res = JSON.parse(readFileSync(sortie, 'utf8')); } catch { /* absent ou illisible */ }
    const erreurs = res === null ? ['fichier absent ou JSON illisible'] : valider(res);
    if (erreurs.length === 0) return { res };
    if (essai === 1 || !a.session) return { echec: raison(erreurs, a, sessions) };
    a = appeler(exec, ['-p', `Ton JSON dans ${sortie} est invalide : ${erreurs.join(' ; ')}. Réécris-le, rien d'autre.`, '--resume', a.session, ...commun], o, vu);
    sessions.push(a.session || '?');
  }
}
type Rendu = { res: unknown } | { echec: string };
const NON_JUGE = 'non-juge.txt';
/** L1098 : `{ jugement_echec }` quand le dernier juger() de ce dossier a rendu null (sa raison, écrite par lui), sinon `{}`. */
export function echecDuJuge(dirEval: string): { jugement_echec?: string } {
  try { return { jugement_echec: readFileSync(join(dirEval, NON_JUGE), 'utf8') }; } catch { return {}; }
}

/** `demandes` : liste des demandes d'une séquence (champ {{DEMANDES}} des briefs), vide pour un banc ; `attendues` : sorties attendues cachées (R35),
 * vide pour un banc, avec leurs témoins de calibrage pour une séquence qui en a (L1089).
 * Un null laisse sa raison (passe, erreurs, sessions) dans `<dirEval>/non-juge.txt`, que lit `echecDuJuge` : un banc non jugé dit pourquoi (L1098). */
export function juger(b: Banc, clones: Record<string, string>, dirEval: string, modele: string, exec: Executeur, tirage = Math.random, demandes = '', attendues: Sortie[] | SortiesCalibrees = []): Jugement | null {
  const rate = (r: string) => { writeFileSync(join(dirEval, NON_JUGE), r); return null; };
  const noms = Object.keys(clones) as [string, string];
  const anon = anonymiser(noms, tirage), cal = calibrage(attendues, tirage), sorties = cal.sorties;
  rmSync(dirEval, { recursive: true, force: true });
  const vu = claudeVide(); // ce que les sessions des juges ont dit d'elles-mêmes
  const passes = ['meca', 'ordre-1', 'ordre-2'].map((n) => join(dirEval, n)); // R39 : une passe = un dossier et un cwd, rien de visible d'une autre
  const copier = (p: string, a: Record<'X' | 'Y', string>): boolean => {
    mkdirSync(p, { recursive: true }); writeFileSync(join(p, 'demande.md'), lireDemande(b));
    for (const k of ['X', 'Y'] as const) {
      try {
        writeFileSync(join(p, `${k}.patch`), execFileSync('git', ['diff', `${b.base}..HEAD`, '--', '.', ...HORS_DIFF], { cwd: clones[a[k]], encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'] }));
      } catch { return false; }
      cpSync(clones[a[k]], join(p, k), { recursive: true }); // L1086 : la recette d'écran des bras, sans ecran.json (commande de mesure.md)
      if (b.visible || sorties.length) cpSync(RECETTE, join(p, `${k}.captures`, 'ecran.mjs'));
      rmSync(join(p, k, '.git'), { recursive: true, force: true }); // la copie ne doit pas trahir le bras
    }
    return true;
  };
  try {
    mkdirSync(dirEval, { recursive: true });
    if (!copier(passes[0], anon)) return rate('copie des livrables : git diff base..HEAD en échec');
    const pose = poserTemoins(b, cal, passes[0]); // L1089 : avant tout juge, un témoin qui ne s'installe pas n'en lance aucun
    if (pose) return rate(pose);
    const v = (p: string) => ({ EVAL: p, SECRETS: b.secrets, MESURE: join(b.secrets, 'mesure.md'), TESTS: b.tests, DEMANDES: demandes }), sMeca = join(passes[0], 'meca.json');
    const lst = sorties.map((x, i) => `S${i + 1} (i=${i + 1}). étape ${x.k} : ${x.sortie}`).join('\n'), tem = briefTemoins(cal, v(passes[0]));
    const so = sorties.length ? '\n' + remplir('juge-sorties.md', { ...v(passes[0]), LISTE: lst, TEMOINS: tem }).trimEnd() : '';
    const valider = (x: unknown) => validerMeca(x, sorties, Boolean(cal.at));
    const rm = demander(remplir('juge-mecanique.md', { ...v(passes[0]), SORTIE: sMeca, SORTIES: so }), sMeca, valider, passes[0], modele, exec, vu);
    if ('echec' in rm) return rate(`juge mécanique : ${rm.echec}`);
    const meca = rm.res as MecaRendu;
    const rl = sortiesJugees(meca, cal, { dir: join(dirEval, 'preuves'), modele, exec, vu });
    if (typeof rl === 'string') return rate(`relecture des preuves des sorties : ${rl}`);
    const ecran = (p: string) => (b.visible ? remplir('juge-ecran.md', v(p)).trim() : 'Pas d\'écran : ui = "na".'); // recette et carte non dessinée : L1086
    const ordres: Ordre[] = [];
    for (const [a, p] of [[anon, passes[1]], [{ X: anon.Y, Y: anon.X }, passes[2]]] as const) { // R39 : second passage à ordre permuté (biais de position)
      if (!copier(p, a)) return rate(`juge aveugle ${p.slice(-7)} : copie des livrables en échec`); // le juge à l'aveugle voit les livrables, pas les mutations
      const f = join(p, 'aveugle.json'), av = demander(remplir('juge-aveugle.md', { ...v(p), ECRAN: ecran(p), SORTIE: f }), f, validerAveugle, p, modele, exec, vu);
      if ('echec' in av) return rate(`juge aveugle ${p.slice(-7)} : ${av.echec}`); // ordre-1 ou ordre-2
      ordres.push({ ...(av.res as Avis), anonymat: a });
    }
    return { meca: { [anon.X]: meca.X, [anon.Y]: meca.Y }, remplaces: meca.remplaces, ...combiner(ordres), anonymat: anon, modeles_juge: vu.modeles,
      autres_modeles_juge: vu.autres_modeles, ...rangerTemoins(cal, rl) };
  } finally { for (const p of passes) for (const k of ['X', 'Y', 'T', 'U']) rmSync(join(p, k), { recursive: true, force: true }); } // copies effacées sur tous les chemins
}
