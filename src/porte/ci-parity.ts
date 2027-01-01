import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, posix } from 'node:path';
import { parse } from 'yaml';
import { PorteRefusee, porteRefuseeTexte, readPorteConfig } from './porte-config.js';
import { isObject } from '../config/yaml-keys.js';
import type { GateTest } from './gate-parts.js';

/** Une commande de test que la CI du dépôt joue et que la porte (`porte.test`, `porte.build`) ne joue pas. */
export interface CiGap {
  command: string;
  /** Le fichier de workflow où elle est lue, sous `.github/workflows/`. */
  workflow: string;
  /** La porte n'est pas lue (ancien nom `orchestrate:`, `PorteRefusee`) : la parité n'est pas vérifiée, voici pourquoi ; `command` et `workflow` vides. */
  refus?: string;
}

const WORKFLOWS = '.github/workflows';
/** Profondeur à laquelle un script npm qui en appelle un autre est suivi (garde contre `a` → `b` → `a`). */
const SCRIPT_DEPTH = 3;
/** Les lanceurs de tests reconnus, au début d'une commande (après `npx`, les variables d'environnement et les scripts npm dépliés). */
const TEST_RUNNER = /^((npm|pnpm|yarn) (run )?test(?![\w-])|(vitest|jest|mocha|playwright test|cypress run|pytest|python3? -m pytest|tox|rspec|phpunit|mvn (test|verify)|gradlew? test|go test|cargo test|dotnet test|ng (test|e2e))(?![\w-]))/;
/** Un script npm de test que package.json ne définit pas (ou illisible) : le nom suffit. */
const TEST_SCRIPT = /^(npm|pnpm|yarn) run (test|e2e)\S*/;
/** Les enveloppes d'un lanceur (écran virtuel, délai…), retirées avant la reconnaissance. */
const WRAPPER = /^(xvfb-run|timeout|time|env|nice)(\s+-\S+)*(\s+\d+[smhd]?)?\s+/;
/**
 * Une redirection : vers un descripteur (`2>&1`, `>&2`, sans groupe) ou vers un fichier (`>out.log`, `&>`, `<in`), dont
 * le groupe est vide quand la cible est le mot suivant (`> out.log`).
 */
const REDIRECTION = /^(?:\d*>>?&\d+|(?:&>>?|\d*>>?|\d*<)(\S*))$/;

/**
 * L'indice juste après la construction shell qui commence en `i` : `'…'`, `"…"`, `` `…` `` ou `$(…)` (et `$((…))`), guillemets, backticks et substitutions
 * imbriqués compris, `\` échappant le caractère suivant hors des apostrophes ; `i + 1` si rien n'y commence, la fin de `s` si elle n'est pas fermée.
 */
function skipConstruct(s: string, i: number): number {
  const c = s[i];
  if (c === '\\') return Math.min(i + 2, s.length);
  if (c === "'") {
    const end = s.indexOf("'", i + 1);
    return end < 0 ? s.length : end + 1;
  }
  if (c === '"' || c === '`') return scanUntil(s, i + 1, c, c === '"' ? ['\\', '`', '$('] : ['\\']);
  if (c === '$' && s[i + 1] === '(') return scanUntil(s, i + 2, ')', ['\\', "'", '"', '`', '$(', '(']);
  if (c === '(') return scanUntil(s, i + 1, ')', ['\\', "'", '"', '`', '$(', '(']);
  return i + 1;
}

/**
 * L'indice juste après le `close` qui ferme ce qui s'ouvre avant `i`, en sautant les constructions `nested` (voir
 * `skipConstruct`) ; la fin de `s` sans fermeture.
 */
function scanUntil(s: string, i: number, close: string, nested: string[]): number {
  while (i < s.length) {
    if (s[i] === close) return i + 1;
    i = nested.some((n) => s.startsWith(n, i)) ? skipConstruct(s, i) : i + 1;
  }
  return s.length;
}

/** Les constructions qu'un mot shell avale en entier, séparateurs et parenthèses qu'elles contiennent compris. */
const WORD_CONSTRUCTS = ['\\', "'", '"', '`', '$('];

/** `command` sans ses affectations de tête (`CI=1`, `FOO="a b"`, `PATH="$(ls -d "$HOME"/… | tail -1):$PATH"`) : chaque valeur est lue comme un mot shell,
 * substitutions et guillemets imbriqués compris, et doit être suivie d'un blanc. */
function withoutEnvPrefix(command: string): string {
  let rest = command;
  for (let name = /^\w+=/.exec(rest); name; name = /^\w+=/.exec(rest)) {
    let i = name[0].length;
    while (i < rest.length && !/\s/.test(rest[i]!)) i = WORD_CONSTRUCTS.some((n) => rest.startsWith(n, i)) ? skipConstruct(rest, i) : i + 1;
    if (!/^\s+/.test(rest.slice(i))) break; // affectation seule, sans commande après
    rest = rest.slice(i).trimStart();
  }
  return rest;
}

/**
 * `command` sans ses variables d'environnement de tête, ses enveloppes (`xvfb-run`, `timeout`…) ni `npx`, répétés
 * jusqu'à épuisement (`timeout 60 CI=1 npx vitest`).
 */
function unwrap(command: string): string {
  let rest = command;
  for (let again = true; again; ) {
    const next = withoutEnvPrefix(rest).replace(WRAPPER, '').replace(/^npx(\s+(--no-install|-y|--yes))?\s+/, '');
    again = next !== rest;
    rest = next;
  }
  return rest;
}

function packageScripts(repo: string, dir: string): Record<string, string> {
  if (dir.startsWith('..') || isAbsolute(dir)) return {}; // hors du dépôt : rien à lire
  try {
    const pkg = JSON.parse(readFileSync(join(repo, dir, 'package.json'), 'utf8')) as { scripts?: unknown };
    return isObject(pkg.scripts) ? Object.fromEntries(Object.entries(pkg.scripts).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};
  } catch {
    return {}; // pas de package.json, ou illisible : les commandes npm restent telles quelles
  }
}

/** Le caractère `i` de `line` sépare deux commandes : `|`, `;` ou un `&` qui n'est pas celui d'une redirection (`2>&1`, `>&2`, `&> f`). */
function isSeparator(line: string, i: number): boolean {
  const c = line[i];
  if (c === '|' || c === ';') return true;
  return c === '&' && line[i - 1] !== '>' && line[i + 1] !== '>';
}

/**
 * Découpe une ligne sur `&&`, `||`, `|` et `;` hors des guillemets, backticks et substitutions `$(…)` (un `|` ou une parenthèse dans
 * `PATH="$(ls … | tail -1)"` ne coupe pas la commande ; les redirections `2>&1` restent dans leur commande) ; chaque parenthèse de sous-shell devient un
 * segment `(` ou `)`.
 */
function splitLine(line: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (WORD_CONSTRUCTS.some((n) => line.startsWith(n, i))) {
      i = skipConstruct(line, i) - 1;
    } else if (c === '(' || c === ')') {
      parts.push(line.slice(from, i), c);
      from = i + 1;
    } else if (isSeparator(line, i)) {
      parts.push(line.slice(from, i));
      if ((c === '&' || c === '|') && line[i + 1] === c) i++;
      from = i + 1;
    }
  }
  parts.push(line.slice(from));
  return parts.map((s) => s.trim()).filter(Boolean);
}

/** Les commandes simples d'un texte shell : lignes (continuations `\` jointes, commentaires et vides écartés) puis `&&`, `||`, `|` et `;` hors guillemets. */
function segments(text: string): string[] {
  const lines = text.replace(/\s*\\\r?\n\s*/g, ' ').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  return lines.flatMap(splitLine);
}

/** Une commande feuille et le dossier où elle joue ; `passes` : ce que `npm run x -- …` ajoute au script déplié. */
interface Feuille { command: string; passes: string; dir: string }

/**
 * Les commandes feuilles de `text`, `npm test` / `npm run x` (variables d'environnement et enveloppes devant comprises
 * : `CI=true npm test`) remplacés par le script de package.json de `dir` (suivi à travers les `cd`, que la parenthèse
 * fermante d'un sous-shell annule) quand il existe.
 */
function leaves(repo: string, dir: string, text: string, depth = SCRIPT_DEPTH): Feuille[] {
  let cwd = dir;
  const outer: string[] = [];
  return segments(text).flatMap((s) => {
    if (s === '(') {
      outer.push(cwd);
      return [];
    }
    if (s === ')') {
      cwd = outer.pop() ?? cwd;
      return [];
    }
    const cd = /^cd\s+(?:"([^"]*)"|'([^']*)'|(\S+))$/.exec(s);
    if (cd) {
      cwd = posix.normalize(posix.join(cwd, cd[1] ?? cd[2] ?? cd[3]!));
      return [];
    }
    const inner = shellC(unwrap(s));
    if (inner !== undefined) return leaves(repo, cwd, inner, depth);
    const script = depth > 0 ? npmScript(s) : undefined;
    const scriptDir = script && posix.normalize(posix.join(cwd, script.dir));
    const body = script ? packageScripts(repo, scriptDir!)[script.name] : undefined;
    if (body === undefined) return [{ command: s, passes: '', dir: posix.join(cwd, '.') }];
    return leaves(repo, scriptDir!, body, depth - 1).map((f) => ({ ...f, passes: `${f.passes} ${script!.passes}`.trim() }));
  });
}

/** Les options de npm, pnpm ou yarn qui ne changent pas le script joué (`npm run -s gate`, `npm test --silent`). */
const NPM_QUIET_OPTION = /^(--silent(=true)?|--if-present|--quiet|--loglevel(=\S+)?|-s|-q|--foreground-scripts)$/;
/** Les options qui désignent le dossier du package.json lu (`npm --prefix app run gate`, `pnpm -C app gate`, `yarn --cwd app gate`). */
const NPM_DIR_OPTION = /^(--prefix|-C|--dir|--cwd)(=(.*))?$/;

/**
 * Le script npm qu'appelle `command` et le dossier de son package.json relatif à celui de la commande, lus mot à mot (L883) : options
 * de `NPM_QUIET_OPTION` et de dossier avant ou après le nom, `run` ou `run-script`, redirections (`2>&1`, `> gate.log`) écartées,
 * arguments après `--` rendus à part (`passes`). Une autre option (`--workspace`, `--filter`) ou un second argument : pas un appel qu'on sait déplier.
 */
function npmScript(command: string): { name: string; dir: string; passes: string } | undefined {
  const [tool = '', ...all] = withoutRedirections(unwrap(command).split(/\s+/));
  if (!/^(npm|pnpm|yarn)$/.test(tool)) return undefined;
  const placed = withoutDirOption(all.includes('--') ? all.slice(0, all.indexOf('--')) : all);
  const rest = placed?.words.filter((w) => !NPM_QUIET_OPTION.test(w)) ?? [];
  const runs = tool === 'npm' ? ['run', 'run-script'] : ['run'];
  const [name, ...more] = runs.includes(rest[0] ?? '') ? rest.slice(1) : rest;
  const passes = all.includes('--') ? all.slice(all.indexOf('--') + 1).join(' ') : '';
  return placed && name && !more.length && /^\w[\w:.-]*$/.test(name) ? { name, dir: placed.dir, passes } : undefined;
}

/** `words` sans son option de dossier (`--prefix app`, `--prefix=app`) et ce dossier, `.` sans elle ; `undefined` pour une option sans valeur. */
function withoutDirOption(words: string[]): { words: string[]; dir: string } | undefined {
  const i = words.findIndex((w) => NPM_DIR_OPTION.test(w));
  if (i < 0) return { words, dir: '.' };
  const d = NPM_DIR_OPTION.exec(words[i]!)!;
  const dir = d[2] ? d[3] : words[i + 1];
  return dir ? { words: [...words.slice(0, i), ...words.slice(i + (d[2] ? 1 : 2))], dir } : undefined;
}

/** Le texte joué par `bash -c '…'` ou `sh -c "…"` (une seule chaîne entre guillemets, rien après) ; `undefined` pour une autre commande. */
function shellC(command: string): string | undefined {
  const m = /^(?:ba|z)?sh\s+-c\s+/.exec(command);
  if (!m) return undefined;
  const at = m[0].length;
  const quote = command[at];
  if ((quote !== "'" && quote !== '"') || skipConstruct(command, at) !== command.length) return undefined;
  const text = command.slice(at + 1, -1);
  return quote === '"' ? text.replace(/\\(["\\$`])/g, '$1') : text;
}

/** Les options qui désignent une autre suite ou un autre projet : elles restent dans la clé, avec leur valeur. */
const SUITE_OPTION = /^(-c|-p|--config|--project|--projects|--selectProjects)(=.*)?$/;

/** `words` sans ses redirections (`2>&1`, `> out.log` avec sa cible, `2>/dev/null`) : elles ne font pas une autre commande. */
function withoutRedirections(words: string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const r = REDIRECTION.exec(words[i]!);
    if (!r) kept.push(words[i]!);
    else if (r[1] === '') i++; // la cible est le mot suivant
  }
  return kept;
}

/**
 * La clé de comparaison : sans variables d'environnement, `npx` ni redirections, coupée au premier argument qui
 * commence par `-` (les autres options ne font pas une autre commande), mais gardant les options de `SUITE_OPTION` où
 * qu'elles soient.
 */
function key(command: string): string {
  const rest = unwrap(command);
  const words = withoutRedirections(rest.replace(/^python3?\s+-m\s+pytest\b/, 'pytest').replace(/^mvn(\s+-\S+)*\s+/, 'mvn ').split(/\s+/));
  const end = words.findIndex((w) => w.startsWith('-') && !SUITE_OPTION.test(w));
  const kept = end < 0 ? words : words.slice(0, end);
  const tail = end < 0 ? [] : words.slice(end);
  tail.forEach((w, i) => {
    if (!SUITE_OPTION.test(w)) return;
    kept.push(w);
    const value = tail[i + 1];
    if (!w.includes('=') && value !== undefined && !value.startsWith('-')) kept.push(value);
  });
  return kept.join(' ');
}

const isTest = (command: string): boolean => TEST_RUNNER.test(key(command)) || TEST_SCRIPT.test(key(command));

/** Les options de vitest et de jest qui ne retirent rien de ce qui est joué, sans « -- » ni « no- » et en camelCase ; toute autre (`--exclude`, `--shard`,
 * `--changed`, `-t`, `--config`, `--watch`) le peut. */
const SANS_EFFET = new Set(('bail cache ci color coverage detectAsyncLeaks detectLeaks detectOpenHandles disableConsoleIntercept errorOnDeprecated execArgv '
  + 'expandSnapshotDiff fileParallelism forceExit hideSkippedTests hookTimeout includeTaskLocation isolate logHeapUsage maxConcurrency maxWorkers minWorkers '
  + 'noStackTrace passWithNoTests pool printConsoleTrace randomize reporter reporters retry run runInBand seed showSeed silent slowTestThreshold '
  + 'teardownTimeout testTimeout verbose vmMemoryLimit workerIdleMemoryLimit').split(' '));
/** Leurs familles : `--coverage.<clé>`, `--sequence.<clé>`, les `--coverage…` et `--collectCoverage…` de jest. */
const FAMILLES = new Set(['coverage', 'retry', 'sequence', 'outputFile', 'poolOptions', 'cache', 'diff']);
const COUVERTURE = /^(coverage|collectCoverage)([A-Z]\w*)?$/;
const deFamille = (nom: string): boolean => (FAMILLES.has(nom.split('.', 1)[0]!) && /^\w+(\.[\w.]+)?$/.test(nom)) || COUVERTURE.test(nom);
/** Celles dont la valeur, quelle qu'elle soit, peut être le mot suivant ; les autres n'y prennent qu'un nombre ou un booléen (`VALEUR`). */
const AVEC_TEXTE = new Set(('reporter reporters maxWorkers minWorkers pool execArgv diff cache.dir outputFile coverage.reporter coverage.provider '
  + 'coverage.reportsDirectory coverageDirectory coverageProvider coverageReporters collectCoverageFrom').split(' '));
const prendUnTexte = (nom: string): boolean => AVEC_TEXTE.has(nom) || /^outputFile\../.test(nom);
const VALEUR = /^(true|false|passed-only|\d+(\.\d+)?(%|[KMG]i?B)?)$/i;

const nomDOption = (mot: string): string => mot.split('=', 1)[0]!.replace(/^--(no-)?/, '').replace(/-(\w)/g, (_, c: string) => c.toUpperCase());

/** `-i`, le `-w` de jest (celui de vitest est `--watch`), un `--watch` coupé, ou une option de `SANS_EFFET` et de ses familles. */
function sansEffet(mot: string, lanceur: string, suivant: string): boolean {
  if (mot === '-i' || /^--(no-watch(-?all)?|watch(-?all)?=false)$/i.test(mot)) return true;
  if (lanceur === 'jest' && /^-w(=?\d+%?)?$/.test(mot)) return mot !== '-w' || VALEUR.test(suivant);
  return mot.startsWith('--') && (SANS_EFFET.has(nomDOption(mot)) || deFamille(nomDOption(mot)));
}
/** Vrai quand `suivant` est la valeur de l'option `mot`, pas un fichier. */
const prend = (mot: string, suivant: string): boolean => !mot.includes('=') && !suivant.startsWith('-') && (prendUnTexte(nomDOption(mot)) || VALEUR.test(suivant));

/** `vitest run` ou `jest` et les fichiers qu'il nomme, quand aucune de ses options ne change ce qui est joué ; undefined sinon (pytest ou go test, eux, jouent un
 * chemin hors de la suite de leur configuration : jamais reconnus ici). */
function suite(command: string): { lanceur: string; fichiers: string[] } | undefined {
  const words = withoutRedirections(unwrap(command).trim().split(/\s+/));
  const lanceur = /^(vitest run|jest)(?= |$)/.exec(words.join(' '))?.[1];
  if (!lanceur) return undefined;
  const fichiers: string[] = [];
  for (let i = lanceur.split(' ').length; i < words.length; i++) {
    const w = words[i]!, suivant = words[i + 1] ?? '-';
    if (!w.startsWith('-')) fichiers.push(w);
    else if (!sansEffet(w, lanceur, suivant)) return undefined;
    else if (prend(w, suivant)) i++;
  }
  return { lanceur, fichiers };
}

/** La porte joue `k`, ou, depuis le même dossier, la suite entière dont la commande ne nomme que des fichiers (`vitest run test/a.test.ts`). */
function covered(played: Jouees, { command, dir }: Feuille, k: string): boolean {
  const s = suite(command);
  return played.cles.has(k) || (s !== undefined && s.fichiers.length > 0 && played.entieres.has(suiteDans(dir, s.lanceur)));
}
/** La suite d'un lanceur est celle du dossier où il joue. */
const suiteDans = (dir: string, lanceur: string): string => `${dir}\0${lanceur}`;

/** `defaults.run.working-directory` d'un job ou d'un workflow. */
const dossierParDefaut = (d: unknown): unknown => (isObject(d) && isObject(d.defaults) && isObject(d.defaults.run) ? d.defaults.run['working-directory'] : undefined);

/**
 * Les commandes `run:` d'un workflow avec leur dossier de travail (étape, sinon défaut du job, sinon du workflow) ; vide si le fichier ne
 * se lit pas ou n'a pas la forme attendue.
 */
function workflowRuns(file: string): { run: string; dir: string }[] {
  let doc: unknown;
  try {
    doc = parse(readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  const jobs = isObject(doc) && isObject(doc.jobs) ? Object.values(doc.jobs) : [];
  return jobs.filter(isObject).flatMap((job) => {
    const defaults = dossierParDefaut(job) ?? dossierParDefaut(doc);
    const steps = Array.isArray(job.steps) ? job.steps : [];
    return steps.filter(isObject).flatMap((step) => {
      if (typeof step.run !== 'string') return [];
      const dir = step['working-directory'] ?? defaults;
      return [{ run: step.run, dir: typeof dir === 'string' ? posix.normalize(dir) : '.' }];
    });
  });
}

/** Ce que la porte joue : la clé de chaque commande, et les suites qu'elle joue entières, par dossier (aucun fichier, aucune option qui en retire). */
interface Jouees { cles: Set<string>; entieres: Set<string> }

/** Les commandes que la porte joue : `porte.test` (chaque partie dans son dossier) et `porte.build`. */
function gateKeys(repo: string, test: GateTest | undefined, build: string | undefined): Jouees {
  const parts = typeof test === 'string' || test === undefined ? [{ dir: '.', run: test }] : test.map((p) => ({ dir: posix.normalize(p.dir), run: p.run }));
  const feuilles = [...parts, { dir: '.', run: build }].flatMap((p) => (p.run ? leaves(repo, p.dir, p.run) : []));
  const entieres = feuilles.flatMap(({ command, passes, dir }) => {
    const s = suite(`${command} ${passes}`);
    return s && !s.fichiers.length ? [suiteDans(dir, s.lanceur)] : [];
  });
  return { cles: new Set(feuilles.map((f) => key(f.command))), entieres: new Set(entieres) };
}

/** La porte lue (`test`, `build`) ; `refus` : la raison d'une porte refusée (`PorteRefusee`), vide pour un cadence.yaml illisible (il a sa propre erreur). */
function gateOf(repo: string): { test?: GateTest; build?: string } | { refus: string } {
  try {
    const { test, build } = readPorteConfig(join(repo, 'cadence.yaml'));
    return { test, build };
  } catch (e) {
    return { refus: e instanceof PorteRefusee ? e.refus : '' };
  }
}

/** L'écart d'une porte refusée : un seul, quand le dépôt a des workflows à comparer ; aucun pour un cadence.yaml illisible (`refus` vide). */
const refusGap = (dir: string, refus: string): CiGap[] => (refus && existsSync(dir) ? [{ command: '', workflow: '', refus }] : []);

/** Les fichiers YAML de `.github/workflows/`, triés ; aucun sans le dossier, ou quand ce n'est pas un dossier. */
function workflowFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  } catch {
    return []; // .github/workflows n'est pas un dossier
  }
}

/**
 * Les commandes de test des workflows CI du dépôt que la porte ne joue pas, dans l'ordre des fichiers, chacune une fois ; vide sans workflows,
 * sans `porte.test` ni `porte.build` (rien à comparer : `noTestGate` le dit déjà) ou avec un cadence.yaml illisible (il a sa propre erreur) ; avec des workflows
 * et une porte refusée pour son ancien nom `orchestrate:`, un seul écart `{ refus }` : la parité n'est pas vérifiée. Une commande est
 * une commande de test (lanceur reconnu, `npm test` et `npm run <script>` dépliés par le package.json de son dossier) ; deux commandes sont la même si elles ne
 * diffèrent que par les variables d'environnement, `npx`, les redirections (`2>&1`, `> out.log`) et les options (`--coverage`) ; des fichiers nommés à
 * `vitest run` ou `jest` sont couverts par une porte qui joue la suite entière depuis le même dossier, aucune option de part ni d'autre n'en retirant (`SANS_EFFET`, L1327, L1377). Un fichier nommé
 * à un autre lanceur, une configuration (`-c`, `--config`) ou un projet (`--project`, `--selectProjects`, `-p`) reste une autre commande.
 */
export function ciParityGaps(repo: string): CiGap[] {
  const porte = gateOf(repo);
  const dir = join(repo, WORKFLOWS);
  if ('refus' in porte) return refusGap(dir, porte.refus);
  const { test, build } = porte;
  if (!test && !build) return [];
  const played = gateKeys(repo, test, build);
  const seen = new Set<string>();
  const gaps: CiGap[] = [];
  for (const workflow of workflowFiles(dir)) {
    for (const { run, dir: cwd } of workflowRuns(join(dir, workflow))) {
      for (const feuille of leaves(repo, cwd, run)) {
        const { command } = feuille;
        if (!isTest(command) || covered(played, feuille, key(command)) || seen.has(key(command))) continue;
        seen.add(key(command));
        gaps.push({ command, workflow });
      }
    }
  }
  return gaps;
}

/** La phrase du signalement, sans le nom du projet. */
export function ciParityText(g: CiGap): string {
  if (g.refus) return `parité porte ↔ CI non vérifiée : ${porteRefuseeTexte(g.refus)}`;
  return `parité porte ↔ CI : la CI (${g.workflow}) joue « ${g.command} », que porte.test et porte.build ne jouent pas — une porte verte ne dit rien de ce test, il ne rougira qu'à la CI`;
}


/** Écrit une ligne par écart ; `prefix` précède chacune (indentation et nom du dépôt du dry-run). */
export function reportCiParity(repo: string, out: (line: string) => void, prefix = ''): void {
  ciParityGaps(repo).forEach((g) => out(`${prefix}${ciParityText(g)}`));
}

/** Le champ `ciGaps` d'une ligne du tour : vide quand la porte couvre la CI. */
export function ciGapsField(repo: string): { ciGaps?: CiGap[] } {
  const ciGaps = ciParityGaps(repo);
  return ciGaps.length ? { ciGaps } : {};
}
