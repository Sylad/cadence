// Un lot qui touche un skill, un agent ou leur doc rejoue les cas d'éval du plugin qui les concernent avant d'être clos, pas seulement à la publication : sinon
// un lot passe ses revues et l'éval ne le voit rouge qu'à la publication, des heures plus tard. La clé `evals` de cadence.yaml dit quels cas couvrent quels
// fichiers ; `cadence eval <lot>` rejoue les cas que touche le lot et note leur verdict par sha ; `raf done` refuse le lot tant qu'un de ces cas n'a pas de
// verdict vert pour le contenu actuel de ses fichiers.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CODE_NON_JUGEE, combiner, jugerPassage, lireAgregat, mesureDuCas, type Jugement } from '../scripts/eval-plugin.mjs';
import { docSyncSet } from './docsync/docsync.js';
import { gradedByModel, onBase, startOfLot, worseThan } from './lot-evals-base.js';
import { changedFiles, git, tryGit } from './git.js';
import { RafError } from './plan/plan.js';
import { sharedStateDir } from './session/state.js';
import { isObject, list, readYamlKey } from './config/yaml-keys.js';

/** Une entrée de la clé `evals` : les cas d'éval du plugin que rejoue un lot dont un fichier correspond à `paths`. */
interface EvalEntry {
  /** Motifs des fichiers couverts (mêmes motifs que `docs.sync` et `bounds`, `!motif` pour exclure). */
  paths: string[];
  /** Noms des cas (dossiers de `evals/`). */
  cases: string[];
}

const KEYS = ['paths', 'cases'];
/** Le dossier des cas, celui que lit `claude plugin eval` par défaut. */
const EVALS_DIR = 'evals';
/** Le registre des verdicts, dans le dossier d'état partagé des worktrees (un lot évalué dans son worktree est clos dans l'arbre principal). */
const RECORDS = 'evals-lots.json';

/** La clé `evals:` de `file` : liste vide quand le fichier ou la clé manquent ; `RafError` sur une forme refusée. */
export function readEvalEntries(file: string): EvalEntry[] {
  const raw = readYamlKey(file, 'evals');
  if (raw == null) return [];
  const bad = (what: string) => new RafError(`${file} : evals${what}`);
  if (!Array.isArray(raw)) throw bad(' : liste attendue (evals: [{ paths: [skills/deliver/**], cases: [deliver-sha] }])');
  return raw.map((entry, i) => {
    if (!isObject(entry)) throw bad(`[${i}] : objet attendu`);
    for (const k of Object.keys(entry)) if (!KEYS.includes(k)) throw bad(`[${i}].${k} inconnu (attendu : ${KEYS.join(', ')})`);
    const paths = list(entry.paths).map((p) => p.trim());
    if (!paths.length || paths.some((p) => !p)) throw bad(`[${i}].paths : au moins un motif de chemin non vide attendu`);
    const cases = list(entry.cases).map((c) => c.trim());
    if (!cases.length || cases.some((c) => !/^[\w.-]+$/.test(c))) throw bad(`[${i}].cases : au moins un nom de cas (dossier de ${EVALS_DIR}/) attendu`);
    return { paths, cases };
  });
}

/** Les entrées, plus une par cas cité pour son propre dossier (`evals/<cas>/**`) : changer la question ou un grader rejoue le cas. */
const withCaseDirs = (entries: EvalEntry[]): EvalEntry[] => [
  ...entries,
  ...[...new Set(entries.flatMap((e) => e.cases))].map((c) => ({ paths: [`${EVALS_DIR}/${c}/**`], cases: [c] })),
];

/** Les cas des entrées dont un fichier de `files` correspond aux `paths`, sans doublon, dans l'ordre des entrées. */
export function casesFor(entries: EvalEntry[], files: string[]): string[] {
  return [...new Set(withCaseDirs(entries).filter((e) => files.some(docSyncSet(e.paths))).flatMap((e) => e.cases))];
}

/** Les motifs de toutes les entrées qui citent `name` : ce dont dépend le verdict du cas. */
export function pathsOf(entries: EvalEntry[], name: string): string[] {
  return [...new Set(withCaseDirs(entries).filter((e) => e.cases.includes(name)).flatMap((e) => e.paths))];
}

/** Un verdict de `cadence eval` : un cas joué au sha `sha` (arbre propre pour ses fichiers), vert quand `code` vaut 0. */
interface EvalRecord {
  case: string;
  lot: string;
  sha: string;
  code: number;
  /** Le score « with » du cas (celui du rejeu quand il a eu lieu), essais en erreur non comptés ; null sans résultat lisible. */
  score: number | null;
  date: string;
  /** Le dossier des résultats, relatif au dépôt. */
  dir: string;
  /** L1287 : le cas n'a pas pu être jugé (connexion, limite d'usage, délai) ; la cause. Ce verdict n'en remplace aucun autre. */
  nonJuge?: string;
  /** L1309 : le cas rouge a été rejoué sur le point de départ du lot (main) ; son sha et son score. Code 0 : le lot ne fait pas moins bien. */
  base?: { sha: string; score: number | null };
}

const recordsFile = (root: string): string => join(sharedStateDir(root), RECORDS);

export function readEvalRecords(root: string): EvalRecord[] {
  const f = recordsFile(root);
  if (!existsSync(f)) return [];
  try {
    const doc = JSON.parse(readFileSync(f, 'utf8')) as unknown;
    return Array.isArray(doc) ? (doc as EvalRecord[]) : [];
  } catch {
    return []; // registre illisible : aucun verdict ne vaut, `cadence eval` le réécrit
  }
}

function addEvalRecords(root: string, records: EvalRecord[]): void {
  writeFileSync(recordsFile(root), `${JSON.stringify([...readEvalRecords(root), ...records], null, 2)}\n`);
}

/** Les fichiers de `paths` qui diffèrent entre `sha` et HEAD ; null quand git ne connaît pas `sha`. */
function differing(root: string, sha: string, paths: string[]): string[] | null {
  const out = tryGit(root, ['-c', 'core.quotepath=off', 'diff', '--name-only', '-z', sha, 'HEAD']);
  return out === null ? null : out.split('\0').filter(Boolean).filter(docSyncSet(paths));
}

/** Un cas qu'un lot doit rejouer, et pourquoi le dernier verdict ne vaut pas. */
interface EvalGap {
  case: string;
  why: string;
  /** Rouge au dernier rejeu pour ce contenu : le rejouer sans corriger le lot redonnerait rouge. */
  red?: boolean;
}

/** Le verdict le plus récent de `name` qui vaut pour le contenu actuel (HEAD) de ses fichiers, null s'il n'y en a pas. */
function currentVerdict(root: string, entries: EvalEntry[], records: EvalRecord[], name: string): EvalRecord | null {
  const paths = pathsOf(entries, name);
  // un sha complet seulement : « HEAD » ou une branche dans le registre suivrait le dépôt et vaudrait pour tout contenu (L1206)
  for (const r of records.filter((x) => x.case === name && !x.nonJuge && isSha(x.sha)).reverse()) {
    if (holds(root, r, paths)) return r;
  }
  return null;
}

const isSha = (sha: unknown): boolean => /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(String(sha));

/** Aucun fichier de `paths` n'a changé entre le sha du verdict et HEAD. */
function holds(root: string, record: EvalRecord, paths: string[]): boolean {
  const diff = differing(root, record.sha, paths);
  return diff !== null && !diff.length;
}

/**
 * Les cas que touche `files` et qui n'ont pas de verdict vert pour le contenu actuel (HEAD) de leurs fichiers : un verdict vaut quand
 * aucun fichier couvert par le cas n'a changé entre son sha et HEAD (un commit de plan, un rebase ou un cherry-pick n'y change rien).
 */
function evalGaps(root: string, entries: EvalEntry[], files: string[], records = readEvalRecords(root)): EvalGap[] {
  return casesFor(entries, files).flatMap((name) => {
    const mine = records.filter((r) => r.case === name);
    if (!mine.length) return [{ case: name, why: 'jamais rejoué' }];
    const v = currentVerdict(root, entries, records, name);
    if (v?.code === 0) return [];
    if (v) return [{ case: name, why: `rouge au dernier rejeu (${v.sha.slice(0, 7)}, ${v.dir})`, red: true }];
    const last = mine.at(-1)!;
    if (last.nonJuge && isSha(last.sha) && holds(root, last, pathsOf(entries, name))) return [{ case: name, why: `non jugée : ${last.nonJuge} — ${last.dir}` }];
    return [{ case: name, why: `fichiers changés depuis le dernier verdict (${String(mine.at(-1)!.sha).slice(0, 7)})` }];
  });
}

/** Les fichiers des commits de travail d'un lot, sans doublon. */
export function filesOfCommits(root: string, shas: string[]): string[] {
  return [...new Set(shas.flatMap((s) => changedFiles(root, s)))];
}

/**
 * La phrase de refus de `raf done`, ou null quand le lot n'a aucun cas à rejouer. La commande vient en tête, entre « » : le 08-12 (L938), noyée en
 * fin de phrase après « cas d'éval du plugin », elle a fait jouer `npm run eval:plugin` (toute la suite, 1,54 $) qui ne note aucun verdict (L1111).
 */
export function evalRefusal(root: string, entries: EvalEntry[], lotId: string, files: string[]): string | null {
  const gaps = evalGaps(root, entries, files);
  if (!gaps.length) return null;
  const touched = files.filter((f) => withCaseDirs(entries).some((e) => docSyncSet(e.paths)(f)));
  const fichiers = `${touched.slice(0, 3).join(', ')}${touched.length > 3 ? ` (+${touched.length - 3})` : ''}`;
  const corriger = gaps.some((g) => g.red) ? 'corriger le lot (cas rouge : lire son rapport, cité plus bas), puis ' : '';
  return `${lotId} : ${corriger}lancer « cadence eval ${lotId} », puis relancer raf done — aucun verdict d'éval vert pour le contenu actuel de ${fichiers} `
    + `(clé evals de cadence.yaml) : ${gaps.map((g) => `${g.case} (${g.why})`).join(', ')} ; cadence eval ${lotId} rejoue ces seuls cas et note leur verdict `
    + `(facturé, ~0,40 $ et ~1 min par cas) ; npm run eval:plugin ou claude plugin eval lancés à la main ne notent aucun verdict et ne débloquent pas raf done`;
}

/** L'enveloppe de rejeu de l'éval, quand le dépôt l'a. */
const EVAL_REPLAY = 'scripts/eval-plugin.mjs';

/**
 * La commande qui rejoue un cas, bras « with » seul (le bras sans plugin ne dit rien d'une régression du plugin et
 * double le coût), trois runs en parallèle : celle de la publication (`npm run eval:plugin`, enveloppée par
 * scripts/eval-plugin.mjs quand le dépôt l'a) quand package.json la déclare, `claude plugin eval .` sinon.
 */
export function evalCommand(root: string, name: string, outDir: string): string[] {
  const pkg = join(root, 'package.json');
  const scripts = existsSync(pkg) ? (JSON.parse(readFileSync(pkg, 'utf8')) as { scripts?: Record<string, unknown> }).scripts : undefined;
  const opts = ['--trust-plugin', '--case', name, '--ablation', 'none', '-j', '3', '--output-dir', outDir];
  if (typeof scripts?.['eval:plugin'] !== 'string') return ['claude', 'plugin', 'eval', '.', '--no-publish', ...opts];
  const npm = ['npm', 'run', 'eval:plugin', '--', ...opts];
  return existsSync(join(root, EVAL_REPLAY)) ? ['node', EVAL_REPLAY, ...npm] : npm;
}

/**
 * Le verdict d'un cas joué, lu dans ses rapports (L1287) : le premier passage, puis le rejeu (`rejeu/<cas>/`) s'il a eu lieu. Sans l'enveloppe de
 * rejeu (`claude plugin eval` direct), un essai en erreur parmi d'autres fait rejouer le cas une fois ici. Code 0 : vert.
 */
function judge(run: EvalRunDeps['run'], root: string, played: { name: string; dir: string; argv: string[]; code: number }): Jugement {
  const { name, dir, argv, code } = played;
  // resolve : le dossier des rapports de main est absolu (L1309)
  const first = lireAgregat(resolve(root, dir));
  const replayDir = join(dir, 'rejeu', name);
  let replay = lireAgregat(resolve(root, replayDir));
  let replayCode = code;
  const m = mesureDuCas(first, name);
  if (code !== 0 && !replay && argv[1] !== EVAL_REPLAY && m && m.erreurs > 0 && m.sains > 0) {
    mkdirSync(resolve(root, replayDir), { recursive: true });
    replayCode = run(argv.map((a) => (a === dir ? replayDir : a)), root);
    replay = lireAgregat(resolve(root, replayDir));
  }
  const verdict = combiner(jugerPassage(first, name, code !== 0), replay ? jugerPassage(replay, name, replayCode !== 0) : null);
  if (code !== 0 && replayCode !== 0) return verdict;
  return { ...verdict, etat: 'vert' };
}

const virgule = (score: number | null): string => (score === null ? '—' : score.toFixed(2).replace('.', ','));

/** La note d'un verdict : « , score 0,67 », vide sans score. */
const scored = (score: number | null): string => (score === null ? '' : `, score ${virgule(score)}`);

/**
 * Le verdict d'un cas, comparé à main quand il est rouge et noté par un modèle (L1309) : la même commande, rejouée sur le point de départ du lot.
 * Rouge seulement si le lot réussit au moins 2 essais sur 3 de moins ; main non jugeable : le lot ne l'est pas non plus.
 */
function againstBase(
  run: EvalRunDeps['run'],
  lot: { root: string; commits?: string[] },
  played: { name: string; dir: string; verdict: Jugement },
): { verdict: Jugement; base?: EvalRecord['base']; detail?: string } {
  const { root, commits = [] } = lot;
  const { name, dir, verdict } = played;
  if (verdict.etat !== 'rouge' || !gradedByModel(join(root, EVALS_DIR, name))) return { verdict };
  const sha = startOfLot(root, commits);
  if (!sha) return { verdict };
  let main: Jugement;
  try {
    // dossier absolu, hors de la copie jetable : les rapports de main restent à côté de ceux du lot
    const out = join(dir, 'main');
    const argvDir = join(root, out);
    main = onBase(root, sha, [join(EVALS_DIR, name), EVAL_REPLAY, 'package.json'], (copy) => {
      mkdirSync(argvDir, { recursive: true });
      const argv = evalCommand(copy, name, argvDir);
      return judge(run, copy, { name, dir: argvDir, argv, code: run(argv, copy) });
    });
  } catch (e) {
    main = { etat: 'non-jugee', cause: `copie de main impossible : ${(e as Error).message.split('\n')[0]}`, score: null, taux: null };
  }
  if (main.etat === 'non-jugee') return { verdict: { ...verdict, etat: 'non-jugee', cause: `main non jugée : ${main.cause}` } };
  const worse = worseThan(verdict.taux, main.taux);
  // un refus à score égal ou supérieur à main se lirait à l'envers sans la part d'essais réussis qui le motive
  const detail = worse && (verdict.score ?? 0) >= (main.score ?? 0) ? ` (essais réussis : ${percent(verdict.taux)} contre ${percent(main.taux)})` : '';
  return { verdict: { ...verdict, etat: worse ? 'rouge' : 'vert' }, base: { sha, score: main.score }, detail };
}

const percent = (share: number | null): string => `${Math.round((share ?? 0) * 100)} %`;

/** Ce que la comparaison à main dit sur la ligne d'un cas. */
function compared(record: EvalRecord): string {
  if (!record.base) return scored(record.score);
  const figures = `${virgule(record.score)} contre ${virgule(record.base.score)}`;
  if (record.code !== 0) return `, moins bien que main : ${figures}`;
  const aveugle = record.base.score === 0 ? ' — ATTENTION : main est à 0 sur ce cas, il ne juge rien : corriger le cas ou le plugin sur main' : '';
  return `, pas moins bien que main : ${figures}${aveugle}`;
}

/** Le code noté au registre : 0 vert, 3 non jugée, sinon celui de la commande (1 quand elle ne l'a pas dit). */
const recordCode = (etat: Jugement['etat'], code: number): number => (etat === 'vert' ? 0 : etat === 'non-jugee' ? CODE_NON_JUGEE : code || 1);

/** Ce que dit un rouge gardé du premier passage, son rejeu n'ayant pas jugé. */
const unconfirmed = ({ suite }: Jugement): string => (suite ? `, rejeu qui ne juge pas (${suite}) : rouge du premier passage` : '');

/** La ligne d'un cas joué ; `detail` précise un rouge (essais réussis, rejeu qui ne juge pas). */
function caseLine(record: EvalRecord, detail: string): string {
  const head = `${record.lot} · ${record.case} : `;
  if (record.nonJuge) return `${head}non jugée : ${record.nonJuge} — ${record.dir}`;
  return `${head}${record.code === 0 ? 'vert' : `rouge (code ${record.code})`}${compared(record)}${record.code === 0 ? '' : detail} — ${record.dir}`;
}

interface EvalRunDeps {
  /** Lance la commande dans `cwd`, sortie à l'écran ; rend son code. */
  run: (argv: string[], cwd: string) => number;
  now: Date;
  out: (line: string) => void;
}

export const spawnEval = (env: Record<string, string | undefined>) => (argv: string[], cwd: string): number =>
  spawnSync(argv[0]!, argv.slice(1), { cwd, stdio: 'inherit', env: env as NodeJS.ProcessEnv }).status ?? 1;

/**
 * Les cas de `cases` sans verdict vert pour le contenu actuel de leurs fichiers, ceux que cite le refus de raf done (L1206 : un cas déjà vert
 * n'est ni rejoué ni facturé) ; dit chaque cas écarté, et qu'il n'y a rien à rejouer quand tous le sont.
 */
function casesToReplay(lot: { root: string; entries: EvalEntry[]; id: string; files: string[] }, cases: string[], out: (line: string) => void): string[] {
  const { root, entries, id: lotId, files } = lot;
  const known = readEvalRecords(root);
  const gaps = new Set(evalGaps(root, entries, files, known).map((g) => g.case));
  for (const name of cases.filter((c) => !gaps.has(c))) {
    out(`${lotId} · ${name} : déjà vert pour le contenu actuel (${currentVerdict(root, entries, known, name)!.sha.slice(0, 7)}), pas rejoué`);
  }
  if (!gaps.size) out(`${lotId} : chaque cas a déjà un verdict vert pour le contenu actuel — rien à rejouer, raf done peut clore le lot`);
  return cases.filter((c) => gaps.has(c));
}

type LotToEval = { root: string; entries: EvalEntry[]; id: string; files: string[]; commits?: string[] };

/**
 * `cadence eval <lot>` : rejoue les cas que touchent les fichiers du lot et qui n'ont pas de verdict vert pour le contenu actuel de leurs fichiers
 * (L1206 : ceux-là seuls, ceux que cite le refus de raf done), un par un, et note chaque verdict au sha de HEAD.
 * Un cas noté par un modèle et rouge est rejoué sur le point de départ du lot (`commits`) : il ne refuse que si le lot fait moins bien (L1309).
 * Refuse quand un fichier couvert par un de ces cas n'est pas commité (le verdict ne dirait rien du contenu noté). Code 0 tous verts, 1 un cas
 * rouge, 3 aucun rouge mais un cas non jugé.
 * `dryRun` : dit les cas et les commandes sans rien lancer.
 */
export function runLotEvals(lot: LotToEval, deps: EvalRunDeps, dryRun = false): number {
  const { root, entries, id: lotId, files } = lot;
  const cases = casesFor(entries, files);
  if (!cases.length) {
    deps.out(`${lotId} : aucun cas d'éval du plugin ne couvre ses fichiers (clé evals de cadence.yaml) — rien à rejouer`);
    return 0;
  }
  const missing = cases.filter((c) => !existsSync(join(root, EVALS_DIR, c, 'prompt.md')));
  if (missing.length) throw new RafError(`cadence eval : cas introuvable(s) sous ${EVALS_DIR}/ : ${missing.join(', ')} (clé evals de cadence.yaml)`);
  // git brut, pas tryGit : rogner la sortie ôterait l'espace de tête de « ␠M chemin » et décalerait le nom.
  const dirty = git(root, ['-c', 'core.quotepath=off', 'status', '--porcelain', '-z', '--untracked-files=all']).split('\0').filter(Boolean).map((l) => l.slice(3));
  const sha = tryGit(root, ['rev-parse', 'HEAD']);
  if (!sha) throw new RafError('cadence eval : le dépôt n\'a aucun commit');
  const stamp = deps.now.toISOString().replace(/[:.]/g, '-');
  const records: EvalRecord[] = [];
  const toReplay = casesToReplay(lot, cases, deps.out);
  if (!toReplay.length) return 0;
  for (const name of toReplay) {
    const unsaved = dirty.filter(docSyncSet(pathsOf(entries, name)));
    if (unsaved.length) throw new RafError(`cadence eval : ${unsaved.join(', ')} non commité(s) — le verdict de ${name} vaut pour un sha, commiter d'abord`);
    const dir = join(EVALS_DIR, 'results', `${lotId.replace(/\//g, '-')}-${name}-${stamp}`);
    const argv = evalCommand(root, name, dir);
    deps.out(`${lotId} · ${name} : ${argv.join(' ')}`);
    if (dryRun) continue;
    mkdirSync(join(root, dir), { recursive: true });
    const code = deps.run(argv, root);
    const { verdict, base, detail = '' } = againstBase(deps.run, lot, { name, dir, verdict: judge(deps.run, root, { name, dir, argv, code }) });
    const record: EvalRecord = {
      case: name, lot: lotId, sha, code: recordCode(verdict.etat, code), score: verdict.score, date: deps.now.toISOString(), dir,
      ...(verdict.etat === 'non-jugee' ? { nonJuge: verdict.cause ?? 'cause inconnue' } : {}),
      ...(base ? { base } : {}),
    };
    records.push(record);
    deps.out(caseLine(record, detail + unconfirmed(verdict)));
  }
  if (dryRun) return 0;
  return concludeEvals(lot, sha, records, deps.out);
}

/** Note les verdicts joués et dit le bilan : code 0 tous verts, 1 un rouge, 3 aucun rouge mais un cas non jugé (L1287). */
function concludeEvals(lot: { root: string; id: string }, sha: string, records: EvalRecord[], out: (line: string) => void): number {
  addEvalRecords(lot.root, records);
  const red = records.filter((r) => r.code !== 0 && !r.nonJuge);
  const unjudged = records.filter((r) => r.nonJuge);
  if (red.length) out(`${lot.id} : ${red.map((r) => r.case).join(', ')} rouge(s) — lire le rapport, corriger le lot, relancer cadence eval ${lot.id}`);
  if (unjudged.length) {
    out(`${lot.id} : ${unjudged.map((r) => r.case).join(', ')} non jugée(s) (${[...new Set(unjudged.map((r) => r.nonJuge))].join(' ; ')}) — pas de verdict sur le lot : rétablir la cause, puis relancer cadence eval ${lot.id}`);
  }
  if (red.length) return 1;
  if (unjudged.length) return CODE_NON_JUGEE;
  out(`${lot.id} : ${records.length} cas vert(s) au sha ${sha.slice(0, 7)}, raf done peut clore le lot`);
  return 0;
}
