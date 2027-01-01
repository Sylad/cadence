// Le formatage, règle du cliquet de cadence analyse (L1070) : le formateur du projet est détecté par techno — Prettier (JS/TS), ruff format (Python),
// Spotless ou google-java-format (Java) — et joué en vérification, sans écrire ; chaque fichier non formaté compte `fichier|format` (1), un fichier que le
// formateur ne sait pas lire `fichier|syntax-error`. Le formateur détecté est un outil de plus de la clé analyse:, jugé par le même cliquet que les
// autres (ligne de base .cadence/analyse/format-<formateur>.json, adoption déclarée, identité gardée). Rien de propre à un dépôt : docs/analyse.md#formatting.
import { isAbsolute, join, relative } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';

const ajouter = (m, cle, n = 1) => { m[cle] = (m[cle] ?? 0) + n; };
const chemin = (racine, dir, p) => relative(racine, isAbsolute(p) ? p : join(racine, dir, p)).split('\\').join('/');
const lignesDe = (t) => (t ?? '').split('\n').map((l) => l.replace(/\r$/, ''));

/** Un formateur qui sort en erreur sans rien lister n'a rien mesuré : jamais « tout est formaté ». */
function exiger(m, code, nom, err) {
  if (code !== 0 && !Object.keys(m).length) throw new Error(`${nom} a échoué (code ${code}) sans lister de fichier : ${(err ?? '').trim().slice(-300) || '(rien)'}`);
  return m;
}

// ── les lecteurs : (sortie, racine, dossier de l'outil, code, erreur) → `fichier|format` ──────────────────────────────────────────────

/** `prettier --list-different` : un fichier non formaté par ligne ; code 2 et `[error] f: SyntaxError…` sur stderr pour un fichier illisible. */
function prettierListe(t, racine, dir, code, err) {
  if (code === null || code > 2) throw new Error(`prettier a échoué (code ${code}) : ${(err ?? '').trim().slice(-300) || '(rien)'}`);
  const m = {};
  for (const l of lignesDe(t).map((x) => x.trim()).filter(Boolean)) ajouter(m, `${chemin(racine, dir, l)}|format`);
  for (const l of lignesDe(err)) {
    const e = /^\[error\] ([^:]+): \w*Error\b/.exec(l);
    if (e) ajouter(m, `${chemin(racine, dir, e[1])}|syntax-error`);
  }
  return exiger(m, code, 'prettier', err);
}

/**
 * `ruff format --check` : « Would reformat: f » sur la sortie, « error: Failed to parse f:l:c: … » sur stderr.
 * Ruff 0.17 (L1387) écrit « unformatted: … » ou « invalid-syntax: … », puis « --> f:l:c » à la ligne suivante (`f:l:c: unformatted: …` en `concise`) :
 * seule la ligne qui suit l'en-tête est lue, le diff affiché ensuite peut contenir n'importe quoi. Un fichier compte une fois par règle.
 */
function ruffFormat(t, racine, dir, code, err) {
  const m = {};
  const lignes = lignesDe(t);
  const noter = (f, regle) => { m[`${chemin(racine, dir, f)}|${regle === 'invalid-syntax' ? 'syntax-error' : 'format'}`] = 1; };
  lignes.forEach((l, i) => {
    const f = /^Would reformat: (.+)$/.exec(l);
    if (f) { noter(f[1].trim(), 'unformatted'); return; }
    const court = /^(\S.*?):\d+:\d+: (unformatted|invalid-syntax): /.exec(l);
    if (court) { noter(court[1], court[2]); return; }
    const long = /^(unformatted|invalid-syntax): /.exec(l), ou = long && /^ *--> (.+?)(?::\d+:\d+)?$/.exec(lignes[i + 1] ?? '');
    if (ou) noter(ou[1], long[1]);
  });
  for (const l of lignesDe(err)) {
    const e = /^error: Failed to parse ([^:]+):\d+:\d+:/.exec(l);
    if (e) ajouter(m, `${chemin(racine, dir, e[1])}|syntax-error`);
  }
  return exiger(m, code, 'ruff format', err);
}

/**
 * `spotless:check` (Maven) ou `spotlessCheck` (Gradle) : après « The following files had format violations: », un fichier par ligne au premier retrait,
 * son diff plus en retrait. Spotless n'en liste qu'une partie : « Violations also present in N other files. » compte sous `(autres fichiers)|format`.
 */
function spotless(t, racine, dir, code, err) {
  const m = {};
  const lignes = [...lignesDe(t), ...lignesDe(err)].map((l) => l.replace(/^\[ERROR\] ?/, ''));
  lignes.forEach((l, i) => { if (l.includes('The following files had format violations:')) violations(lignes, i + 1, (f, n) => ajouter(m, f === null ? '(autres fichiers)|format' : `${chemin(racine, dir, f)}|format`, n)); });
  return exiger(m, code, 'spotless', err);
}

/** Les fichiers listés à partir de la ligne `i` d'un message de Spotless : `compter(fichier, 1)`, ou `compter(null, n)` pour les autres fichiers. */
function violations(lignes, i, compter) {
  let retrait = null;
  for (const l of lignes.slice(i)) {
    const s = l.trim();
    if (!s || s.startsWith("Run '")) return;
    const autres = /^Violations also present in (\d+) other files?\.?$/.exec(s);
    if (autres) { compter(null, Number(autres[1])); continue; }
    if (s === 'Violations also present in:') continue;
    const r = l.length - l.trimStart().length;
    retrait ??= r;
    if (r < retrait) return;
    if (r === retrait) compter(s, 1);
  }
}

/** `google-java-format --dry-run` : un fichier à reformater par ligne ; « f:l:c: error: … » sur stderr pour un fichier illisible. */
function googleJavaFormat(t, racine, dir, code, err) {
  const m = {};
  for (const l of lignesDe(t).map((x) => x.trim()).filter(Boolean)) ajouter(m, `${chemin(racine, dir, l)}|format`);
  for (const l of lignesDe(err)) {
    const e = /^([^:]+\.java):\d+:\d+: error:/.exec(l);
    if (e) ajouter(m, `${chemin(racine, dir, e[1])}|syntax-error`);
  }
  return exiger(m, code, 'google-java-format', err);
}

/** `gofmt -l` : un fichier à reformater par ligne ; « f.go:l:c: … » sur stderr pour un fichier illisible (code 2, 123 par xargs). */
function gofmtListe(t, racine, dir, code, err) {
  const m = {};
  for (const l of lignesDe(t).map((x) => x.trim()).filter(Boolean)) ajouter(m, `${chemin(racine, dir, l)}|format`);
  for (const l of lignesDe(err)) {
    const e = /^([^:]+\.go):\d+:\d+: /.exec(l);
    if (e) ajouter(m, `${chemin(racine, dir, e[1])}|syntax-error`);
  }
  return exiger(m, code, 'gofmt', err);
}

/** Les formats de rapport des formateurs, ajoutés aux LECTEURS de scripts/analyse.mjs (déclarables aussi sous analyse:). */
export const LECTEURS_FORMAT = {
  'prettier-list': prettierListe, 'ruff-format': ruffFormat, spotless, 'google-java-format': googleJavaFormat, 'gofmt-list': gofmtListe,
};

// les extensions que Prettier formate (et où il lit `prettier-ignore`)
const EXT_PRETTIER_FORMATE = new Set(['js', 'cjs', 'mjs', 'jsx', 'ts', 'cts', 'mts', 'tsx', 'vue', 'svelte', 'astro', 'css', 'scss', 'sass', 'less', 'html',
  'htm', 'md', 'mdx', 'yaml', 'yml', 'json', 'json5', 'graphql', 'gql', 'hbs', 'handlebars']);
/**
 * Les fichiers suivis sous `dir` que `.prettierignore` exclut (L1115) : Prettier ne les ouvre jamais, leurs `prettier-ignore` ne comptent pas. git lit
 * chaque `.prettierignore` avec la syntaxe de .gitignore, relatif à son dossier (celui de la racine de l'outil, le seul que Prettier lit en pratique).
 */
function horsPrettier(racine, dir) {
  const r = gitSpawnSync(['ls-files', '-z', '-c', '-i', '--exclude-per-directory=.prettierignore', '--', dir], { cwd: racine, encoding: 'utf8', maxBuffer: 256 << 20 });
  if (r.status !== 0) throw new Error(`git ls-files (.prettierignore) a échoué dans ${racine} : ${r.stderr?.trim() || r.error?.message}`);
  return new Set(r.stdout.split('\0').filter(Boolean));
}

/**
 * Les commentaires qui retirent du code au formateur, comptés comme les directives des autres outils (`fichier|directive:<nom>`). Le troisième terme rend
 * les fichiers que le formateur n'ouvre pas (L1115) : ils n'ont pas de directive pour lui.
 */
export const DIRECTIVES_FORMAT = {
  'prettier-list': [{ test: (f) => EXT_PRETTIER_FORMATE.has(f.slice(f.lastIndexOf('.') + 1)) }, { 'prettier-ignore': /prettier-ignore(?!-end)/g }, horsPrettier],
  'ruff-format': [/\.pyi?$/, { 'fmt-off': /#[ \t]*(?:fmt:[ \t]*(?:off|skip)|yapf:[ \t]*disable)\b/g }],
  spotless: [/\.(?:java|kts?|groovy|scala)$/, { 'spotless-off': /spotless:off/g }],
  'google-java-format': [/\.java$/, {}],
  'gofmt-list': [/\.go$/, {}],
};

/** Vrai si l'outil est un formateur (détecté ou déclaré sous analyse: avec un de ces formats). */
export const estFormateur = (outil) => Object.hasOwn(LECTEURS_FORMAT, outil.format);

// ── la détection : `lire(chemin)` rend le texte d'un fichier à la racine du dépôt (l'arbre, ou le départ du lot), null s'il manque ────────────

// `detecte` (non énumérable : hors de l'identité, que JSON.stringify compare) : un formateur trouvé à la racine, pas une entrée déclarée sous analyse:
const outil = (nom, command, format, configs) => {
  const o = { name: `format-${nom}`, command, format, dir: '.', baseline: `.cadence/analyse/format-${nom}.json`, configs };
  return Object.defineProperty(o, 'detecte', { value: true });
};
/** Vrai pour un formateur détecté (pas déclaré) : sa base se gèle au premier passage (scripts/analyse.mjs, gelerAuPremierPassage). */
export const estDetecte = (o) => o.detecte === true;
const presents = (lire, fichiers) => fichiers.filter((f) => lire(f) !== null);
const json = (t) => { try { return JSON.parse(t); } catch { return null; } };

const EXT_PRETTIER = ['json', 'json5', 'yaml', 'yml', 'toml', 'js', 'cjs', 'mjs', 'ts', 'cts', 'mts'];
const CONFIGS_PRETTIER = ['.prettierrc', ...EXT_PRETTIER.map((e) => `.prettierrc.${e}`), ...EXT_PRETTIER.slice(5).map((e) => `prettier.config.${e}`)];
const DEPENDANCES = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/** Prettier : une config à la racine, la clé `prettier` de package.json, ou prettier dans ses dépendances. `.prettierignore` est une config gardée. */
function prettier(lire) {
  const configs = presents(lire, CONFIGS_PRETTIER);
  const p = json(lire('package.json') ?? 'null');
  const dep = DEPENDANCES.some((k) => p?.[k] && Object.hasOwn(p[k], 'prettier'));
  const source = configs[0] ?? (p && Object.hasOwn(p, 'prettier') ? 'package.json (clé prettier)' : dep ? 'package.json (dépendance prettier)' : null);
  const gardees = [...configs, ...presents(lire, ['.prettierignore'])];
  return source && { techno: 'JS/TS', source, outil: outil('prettier', COMMANDE_PRETTIER, 'prettier-list', gardees) };
}

/**
 * Prettier 3 lit .gitignore, Prettier 2 non (il ne lit que .prettierignore) : un dist/ construit avant la porte entrerait dans la mesure. Les chemins que git
 * ignore (`git ls-files -o -i --exclude-standard --directory` : un dossier ignoré en une ligne, `dist/`) sont donc exclus explicitement, en motifs `!dist/**`
 * que Prettier 2 et 3 lisent sur la ligne de commande. Bash 3.2 suffit (ni mapfile ni sed -z) ; sans git, rien n'est exclu.
 */
export const COMMANDE_PRETTIER = 'set --; while IFS= read -r -d \'\' f; do case "$f" in */) f="$f**";; esac; set -- "$@" "!$f"; '
  + 'done < <(git ls-files -z -o -i --exclude-standard --directory 2>/dev/null); '
  + 'npx --no -- prettier --list-different --no-error-on-unmatched-pattern . "$@"';

/** Go : un go.mod à la racine ; `gofmt -l` sur les .go suivis ou neufs non ignorés (git), hors vendor/. Sans go.mod, pas de formateur Go. */
function go(lire) {
  if (lire('go.mod') === null) return null;
  const commande = "git ls-files -z -co --exclude-standard -- '*.go' ':(exclude)vendor/**' | xargs -0 -r gofmt -l";
  return { techno: 'Go', source: 'go.mod', outil: outil('gofmt', commande, 'gofmt-list', []) };
}

const REQUIREMENTS = ['requirements.txt', 'requirements-dev.txt', 'dev-requirements.txt', 'requirements_dev.txt'];
/** ruff format : ruff.toml ou .ruff.toml, `[tool.ruff]` ou ruff en dépendance dans pyproject.toml, ruff dans un requirements*.txt de la racine. */
function ruff(lire) {
  const configs = presents(lire, ['ruff.toml', '.ruff.toml']);
  const pyproject = lire('pyproject.toml');
  const dansPyproject = pyproject !== null && /^[ \t]*\[tool\.ruff\b|^[ \t]*ruff[ \t]*=|["']ruff\b/m.test(pyproject);
  const requirements = REQUIREMENTS.find((f) => /^[ \t]*ruff\b/m.test(lire(f) ?? ''));
  const source = configs[0] ?? (dansPyproject ? 'pyproject.toml' : requirements);
  return source && { techno: 'Python', source, outil: outil('ruff', 'ruff format --check --no-cache .', 'ruff-format', configs) };
}

/** Java : Spotless (plugin Maven ou Gradle) d'abord, sinon google-java-format (dépendance ou fmt-maven-plugin) sur les .java suivis par git. */
function java(lire) {
  const pom = lire('pom.xml');
  const gradle = ['build.gradle', 'build.gradle.kts'].find((f) => lire(f) !== null);
  const texteGradle = gradle ? lire(gradle) : '';
  if (pom?.includes('spotless-maven-plugin')) return { techno: 'Java', source: 'pom.xml', outil: outil('spotless', 'mvn -q -B spotless:check', 'spotless', []) };
  if (/com\.diffplug\.spotless|\bspotless\s*\{/.test(texteGradle)) {
    const gradlew = lire('gradlew') === null ? 'gradle' : './gradlew';
    return { techno: 'Java', source: gradle, outil: outil('spotless', `${gradlew} -q spotlessCheck`, 'spotless', []) };
  }
  const gjf = [['pom.xml', pom ?? ''], [gradle, texteGradle]].find(([, t]) => /google-java-format|fmt-maven-plugin/.test(t));
  const commande = "git ls-files -z -- '*.java' | xargs -0 -r google-java-format --dry-run";
  return gjf ? { techno: 'Java', source: gjf[0], outil: outil('google-java-format', commande, 'google-java-format', []) } : null;
}

/** Les formateurs détectés à la racine, un par techno : `{ techno, source, outil }` (`source` : le fichier qui l'a fait détecter). */
export const detecterFormateurs = (lire) => [prettier(lire), ruff(lire), java(lire), go(lire)].filter(Boolean);

/**
 * Les outils de la clé analyse: plus les formateurs détectés. Sans outil déclaré, rien (le formatage est une règle du cliquet de cadence analyse, qui
 * n'existe qu'avec la clé). Une entrée déclarée du même nom ou du même format remplace la détection (un formateur dans un sous-dossier : `dir`).
 */
export function avecFormateurs(declares, lire) {
  if (!declares.length) return declares;
  const pris = (o) => declares.some((d) => d.name === o.name || d.format === o.format);
  return [...declares, ...detecterFormateurs(lire).map((d) => d.outil).filter((o) => !pris(o))];
}

export const AUCUN_FORMATEUR = 'formatage : aucun formateur détecté (Prettier pour JS/TS, ruff format pour Python, Spotless ou google-java-format pour Java, gofmt pour Go) : '
  + 'le formatage n\'est pas jugé (docs/analyse.md#formatting)';
