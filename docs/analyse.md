# Static analysis per technology: `analyse:` and `cadence analyse`

Checkstyle, PMD, SpotBugs, ESLint, ruff, the .NET analyzers: each technology has its tools, and a project that adopts them late
has hundreds of findings on day one. `cadence analyse` runs the tools a project declares, freezes what exists in a baseline per
tool, and fails only on **new** violations (L801). The gate of `cadence run` plays it on every run. Nothing in it is specific
to one repository: the tools are commands, their reports are read by format. **Formatting is one of its rules** (L1070): the
project's formatter is detected and every file it would rewrite is a key of the ratchet ([Formatting](#formatting)).

The ratchet is the one of [qualite.md](qualite.md), which guards cadence's own code with ESLint, knip and jscpd
(`scripts/qualite.mjs`); `scripts/analyse.mjs` reuses its comparison, its migration rule and its reading of the start of a lot,
for any tool.

## Declaring the tools

```yaml
analyse:
  - name: eslint                                  # names the baseline: .cadence/analyse/eslint.json
    command: npx eslint -f json .
    format: eslint-json
    configs: [eslint.config.mjs]                  # thresholds and exclusions: frozen like the baseline (below)
  - name: tsc
    command: npx tsc --noEmit --pretty false
    format: tsc
  - name: checkstyle
    dir: backend                                  # where the command runs (default: the repository root)
    command: mvn -q -B checkstyle:checkstyle
    format: checkstyle-xml
    report: target/checkstyle-result.xml          # read from this file (relative to dir), else from the standard output
```

Keys of an entry: `name` (lowercase, digits, dashes; unique), `command`, `format`, and optionally `dir`, `report`, `baseline`
(another path for the baseline file) and `configs`. Paths are relative to the repository, without `..`. Any other key, an
unknown format or a malformed entry is refused by `cadence analyse`, by the run's gate (nothing is played, the run ends
`sans-porte` naming the key) and by the check of `cadence.yaml` that `cadence config` runs before writing.

## Formats

| `format` | Report | What is counted (`file|rule`) |
|---|---|---|
| `eslint-json` | `eslint -f json` | per rule, plus `|total`: the sum of the figures measured (complexity 20 and 31 → 51), as in [qualite.md](qualite.md#the-ratchet) |
| `tsc` | `tsc --noEmit --pretty false` | per error code (`TS2322`); an error with no file under `(global)` |
| `ruff-json` | `ruff check --output-format json` | per code (`C901`, `PLR0913`…); a syntax error under `syntax-error` |
| `checkstyle-xml` | `target/checkstyle-result.xml` (any tool that writes the Checkstyle format) | per check, the last segment of `source` without `Check` (`MethodLength`) |
| `pmd-xml` | `target/pmd.xml` | per `rule` |
| `cpd-xml` | `target/cpd.xml` | `duplication` per file, plus `|lignes`: the lines of the duplicated blocks |
| `spotbugs-xml` | `target/spotbugsXml.xml` | per bug `type`; the file is the `sourcepath` SpotBugs writes (relative to the source root) |
| `prettier-list` | `prettier --list-different` ([Formatting](#formatting)) | `format` per file the formatter would rewrite; `syntax-error` per file it cannot parse |
| `ruff-format` | `ruff format --check` | the same |
| `spotless` | `mvn spotless:check`, `gradle spotlessCheck` | the same; the files Spotless does not list count as `(autres fichiers)|format` |
| `google-java-format` | `google-java-format --dry-run <files>` | the same |
| `gofmt-list` | `gofmt -l <files>` | the same |
| `sarif` | SARIF 2.1: .NET analyzers (`dotnet build -p:ErrorLog=build.sarif%2Cversion=2.1`), Semgrep, CodeQL… | per `ruleId`; a result suppressed in the source still counts |

A file path is made relative to the repository (absolute, `file:` URI, or relative to `dir`).

**A tool never passes for « zero violation »**: a report that is not JSON or XML of the expected root, a declared `report` the
command did not write (it is deleted before each run, so an old one never counts), a command killed or past 20 minutes, or
`tsc` failing with no error line, all exit 2 with the tool's last output. The exit code of the tool itself is not judged:
most of them exit 1 when they find something.

**A tool killed by a signal is replayed once (L932).** A crash (exit 128 + n through the shell, such as V8's « Trace/breakpoint
trap », 133) says nothing about the code: the tool is run again, and the line `analyse : <tool> tué par un signal (code 133,
SIGTRAP) : rejoué une fois après un signal (L932)` says so. Killed again, the command exits with that code (128 + n, not 2),
and the gate of `cadence run` hands the run back red without a correction pass ([porte.md](porte.md#what-the-gate-does-with-a-red)).

**Suppression comments count as violations.** Per format, the files git tracks under `dir` are read and each directive is
counted per file under `directive:<name>`; adding one makes the measure go up like a new finding. Each pattern follows the
way the tool itself recognises its directive, whatever the layout of the comment, and counts too much rather than too little:

- `eslint-json`: ESLint reads a directive at the start of a comment once leading blanks and line breaks are removed, so
  `eslint-disable` (`-line`, `-next-line`) counts after `//`, and after `/*` followed by any blanks, line breaks or `*`
  (`/*⏎ eslint-disable⏎*/`, `/** eslint-disable */`); the inline config `/* eslint <rule>: off */` counts as `eslint-config`
  (any rule set inline, a raised threshold, a quoted rule name, on several lines too), and `/* global x */`,
  `/* globals x */`, `/* exported x */` as `eslint-global` (they switch `no-undef` or `no-unused-vars` off for a name).
  ESLint honours `/* exported */` only with `sourceType: "script"` (ESLint 9 reads a `.js` as a module); the pattern
  cannot know the source type, so it is counted everywhere: too much rather than too little.
- `tsc`: `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` count after `//` or `/*`, and at the start of any line after
  blanks, `/` and `*`: tsc honours the directive on the **last line** of a block comment whatever the lines before say
  (`/* why⏎ @ts-ignore */`).
- `ruff-json`: `# noqa`, `# ruff: noqa`, `# flake8: noqa`, `# ruff: disable[…]`.
- Java: `CHECKSTYLE:OFF` and `@SuppressWarnings("checkstyle:…")`; `NOPMD` and `@SuppressWarnings("PMD…")`;
  `@SuppressWarnings("all")` for both; `CPD-OFF`; `@SuppressFBWarnings`.
- `sarif` (.cs, .vb): `#pragma warning disable` and `[SuppressMessage]`.
- Formatters: `prettier-ignore` (and `prettier-ignore-start`, not `-end`) in the files Prettier formats; `# fmt: off`,
  `# fmt: skip` and `# yapf: disable` for ruff format; `spotless:off` for Spotless (.java, .kt, .kts, .groovy, .scala).

**`.cadence/` is never measured (L1108).** The files under `.cadence/` at the root of the repository (baselines, request
register, plan) are cadence's tooling, not the project's code: neither their directives nor the findings a tool reports in
them count. A baseline quotes the keys it counts (`src/a.ts|directive:prettier-ignore`); read as a project file, the
baseline frozen at the first pass made its own directives appear (`0 → 2` against `main`, a red gate with no fault).

## The ratchet

1. `cadence analyse --init` measures once and writes one baseline per tool (`.cadence/analyse/<name>.json`, keys sorted),
   to commit with the code. It refuses when the baseline exists.
2. `cadence analyse` measures again: a key **higher** than in the baseline, or absent from it (a new file, a rule never
   broken), fails with exit 1 and names it (`src/b.ts|TS2322 : 0 → 1`). The existing code passes.
3. A measure that went **down** passes, with a reminder; `cadence analyse --ecrire` writes the gain, and refuses (writing
   nothing) if anything got worse. The baseline is only ever lowered.
4. `--contre <ref>` (what the run's gate passes: its target branch) also judges the baseline of the lot against the one at
   the start of the lot (merge-base with `<ref>`), with the guards of `scripts/qualite.mjs`: a key raised by hand is refused
   (« remonte par rapport à main »), and so is a key of a new file above its measure (a moved file whose baseline was edited
   up: it would leave room to grow back in the next lot). **A tool changes identity only in a lot the plan declares
   `config: true`**: an entry of `analyse:` removed or changed (name, command, format, dir, report, baseline, configs), or a
   file of `configs` that differs from the start, is refused unless every commit that touches it cites only such lots, or the
   run is on the branch of such a lot (which then touches nothing but configs, baselines and tests). Such a lot is judged on
   its **net diff** from the start (L826): a doc or code file that one commit changed and a later commit put back exactly as
   it was no longer counts, so a revert commit is enough (no squash); a net diff that still touches anything else is refused,
   naming those files only. The plan is read **at the start** (`--contre <ref>`), never in the tree: a lot that gained
   or lost `config: true` after the start is judged as it was there, and every refusal that depends on it says so
   (« — plan lu à main (1a2b3c4), pas dans l'arbre : … », L928); push the plan change alone, before the lot. The rule and its reading
   of the plan are shared with [qualite.md](qualite.md) (`scripts/lot-de-config.mjs`). A project **without a native plan**
   has no such lot: there a config changes by a declared change
   ([Changing a config without a native plan](#changing-a-config-without-a-native-plan)). **A baseline is born only
   declared** ([Adopting a tool](#adopting-a-tool)), the gate says so each time, and **a new baseline is its measure**.
   A baseline is new when it was not the baseline of the **same tool** (same `name`, same path) at the start of the lot:
   the file was absent, or it was there but no tool of that name read it — an orphan left behind by a tool that was
   removed, a file an ordinary lot put there in advance. Its content was judged by nobody, so it is no ceiling: the
   baseline must equal what the tool measures at the judged commit — no key above its measure, no key the measure does
   not have (a file that does not exist, a rule never broken). A baseline written or raised by hand is refused
   (« ligne de base neuve … différente de la mesure », the keys named), adopted or not: it would pass the adoption,
   then let the next lots add violations up to the invented ceiling. `cadence analyse --init --outil <name>
   --contre <ref>` measures it again, an orphan file included.
5. **Moving or splitting a file** makes new keys: `cadence analyse --migrer --contre main` rewrites the baseline only if no
   file that existed went up, no total went up, and each new file is credited by its source (the file it takes at least
   50 % of its lines from), as `--migrer` in [qualite.md](qualite.md#the-ratchet). A copy that leaves its source intact is refused.

`--outil <name>` plays one tool. Exit codes: 0 green, 1 refused, 2 a tool or the command could not run.

## Formatting

A file that is not formatted is a finding like any other: `cadence analyse` detects the project's formatter, runs it in
**check mode** (it never writes a file) and counts `<file>|format` for each file it would rewrite, `<file>|syntax-error` for
each file it cannot parse. The existing files are frozen in the baseline; a lot that adds a badly formatted file, or
leaves a clean one unformatted, turns the gate red (`src/new.ts|format : 0 → 1`).

Detection reads the root of the repository, one formatter per technology (`scripts/formatage.mjs`):

| Technology | Detected when | Tool (baseline) | Command |
|---|---|---|---|
| JS/TS | `.prettierrc`, `.prettierrc.*`, `prettier.config.*`, the `prettier` key of `package.json`, or `prettier` in its dependencies | `format-prettier` | `npx --no -- prettier --list-different --no-error-on-unmatched-pattern . '!dist/**' …` (below) |
| Python | `ruff.toml`, `.ruff.toml`, `[tool.ruff]` or ruff as a dependency in `pyproject.toml`, `ruff` in a `requirements*.txt` | `format-ruff` | `ruff format --check --no-cache .` |
| Java | `spotless-maven-plugin` in `pom.xml`, or the Spotless plugin in `build.gradle(.kts)` | `format-spotless` | `mvn -q -B spotless:check`, `./gradlew -q spotlessCheck` (`gradle` without a wrapper) |
| Java | otherwise `google-java-format` or `fmt-maven-plugin` in `pom.xml` or `build.gradle(.kts)` | `format-google-java-format` | `git ls-files -z -- '*.java' \| xargs -0 -r google-java-format --dry-run` |
| Go | `go.mod` | `format-gofmt` | `git ls-files -z -co --exclude-standard -- '*.go' ':(exclude)vendor/**' \| xargs -0 -r gofmt -l` |

- **No formatter**: the output says so on its last line (« analyse : formatage : aucun formateur détecté (…) : le formatage
  n'est pas jugé ») and nothing fails. It is said with any option except `--outil`.
- **A detected formatter is a tool of the ratchet**, as if it were declared under `analyse:` (which must hold at least one
  tool: without the key, `cadence analyse` does not run at all). Its baseline is `.cadence/analyse/format-<name>.json`.
- **Its baseline freezes on the first pass**, like the existing code of any rule: right after the upgrade of cadence, a
  repository that already had its formatter keeps a green gate. With `--contre`, a formatter detected at the start of the
  lot (same identity) whose baseline the start does not have is frozen at **the measure of the start** (a throwaway
  worktree of the merge-base, with the repository's `node_modules` linked): the existing unformatted files pass, a file the
  lot adds or leaves unformatted is red, and a baseline the lot commits above that measure is refused. Without `--contre`
  the baseline is frozen at today's measure. The gate writes the file and says so
  (« analyse : formatage : base gelée au premier passage : format-prettier (…) — N fichier(s) non formaté(s) à main,
  l'existant passe ; écrite, à versionner »); commit it, or the next lot measures its start again (the same verdict, twice
  the formatter's time). **In a `cadence run` the run commits it for you**: before each gate it freezes the baseline at
  the same measure of the start and commits it alone, in a commit of the lot
  (`chore(<lot>): gèle la base de formatage au premier passage (cadence run <id>)`, trailer `Cadence-Run-Gel`), so the
  gate judges a tree equal to its commit (its verdict is recorded), the target branch receives the baseline with the lot,
  and the next lots are judged against it: a badly formatted file committed outside a gate is then named, not frozen.
  The run removes that commit before a rebase and freezes again on the updated target, so a baseline that reached the
  target meanwhile never conflicts. The line « base gelée au premier passage » goes to the run's log and to the detail
  of its `integre` state (« … — à relire »), with the commit. A baseline the session left untracked is committed when it
  equals the measure of the start; a different one is left to the gate, which refuses it.
  When a repository hook refuses that commit, the gate writes the baseline untracked; if the target receives its own
  baseline meanwhile, the run sets the untracked one aside before rebasing (the target's, versioned, is authoritative) and
  says so in its log (« base de formatage non suivie retirée avant le rebase (L1076) », « identique » when both hold the same
  measure, however written), instead of a conflict with no file. If the rebase does not go through (another untracked file
  blocks it, a conflict is abandoned), the baseline is put back as it was (« … remise en place (L1076) »); the run puts it back
  before every session it starts, the conflict session included, so no session ever works on a worktree without its baseline
  (a run cut between the two gets it back the same way when it resumes). Once a rebase has gone through, the copy set aside is forgotten for good:
  a target that later deletes the baseline does not see the old one come back. The baseline is moved, never copied then
  deleted, and put back without overwriting: a baseline written meanwhile (the gate, an editor) is the one kept
  — on a volume without hard links too, where its place is created exclusively. A baseline left next to its place by a stop in
  the middle of a move across volumes (`.format-*.json.l1076-prise-<pid>`) is found and put back the same way. « identique »
  compares numbers as written (`1e400` and `2e400` differ, `1` and `1.0` do not).
  A formatter the lot **adds** (no formatter at the start), or one declared under `analyse:`, is born
  like any other tool ([Adopting a tool](#adopting-a-tool)): `cadence analyse --init --outil format-prettier`, then
  `Analyse-adoption: format-prettier`.
- **Its identity is guarded** like a declared one: the formatter config files found at the root (`.prettierrc*`,
  `prettier.config.*`, `.prettierignore`, `ruff.toml`, `.ruff.toml`) are its `configs`, so an exclusion added or a formatter
  removed to escape the ratchet is refused outside a `config: true` lot (or an `Analyse-config` line without a native plan).
  A config held in a manifest (`package.json`, `pyproject.toml`, `pom.xml`) is not frozen; keep it in its own file.
- **A formatter that does not answer never passes for « all formatted »**: Prettier detected but not installed (`npx --no`
  refuses to download it), ruff, Maven or gofmt missing (a `go.mod` without the Go toolchain), a build that fails before
  checking: exit 2 with the formatter's output. No `go.mod` at the root: no Go formatter, and the « aucun formateur » line
  names gofmt with the others.
- **Ignored paths stay out.** Prettier 3 reads `.gitignore`, Prettier 2 does not (only `.prettierignore`): a `dist/` built
  before the gate would enter the measure. The Prettier command therefore excludes every path git ignores
  (`git ls-files -o -i --exclude-standard --directory`: `dist/`, `build/`, a `*.local.js`) as `!dist/**` patterns, which
  both versions read on the command line. ruff reads `.gitignore`; google-java-format and gofmt get their files from git.
  The `prettier-ignore` directives are counted in the same files Prettier reads: a file `.prettierignore` excludes
  (gitignore syntax, relative to the folder of that `.prettierignore`) is never opened by Prettier, so its comments count
  for nothing, and `.cadence/` (baselines, plan) is never measured.
- **Spotless may download on its first pass.** `mvn spotless:check` and `gradle spotlessCheck` resolve the Spotless plugin
  and its formatter (google-java-format, palantir…) from the Maven repositories the first time, as any build does. A gate
  without network and without them in the local repository (`~/.m2`, `~/.gradle`) ends with exit 2 (« build failed »):
  run the check once with network (or `mvn dependency:go-offline`) on that machine. Prettier (`npx --no`), ruff and
  gofmt never download anything.
- **Declared instead of detected**: an entry of `analyse:` with the same `name` or one of these four `format`s replaces the
  detection, e.g. Prettier in a subfolder of a monorepo (`dir: web`, `format: prettier-list`). Spotless lists at most a few
  files and counts the others (`(autres fichiers)|format`); for a per-file count on a large Java codebase, declare
  `google-java-format` instead.

## Adopting a tool

A baseline that was not the baseline of the same tool at the start of the lot is a fresh measure: whatever the code
holds that day is frozen. So it never appears silently, it never replaces a judge that existed, and it holds nothing but
the measure (rule 4). A tool removed and declared again later starts from its measure, not from the file it left: the
gate then adds « — fichier repris de main (1a2b3c4), où il n'était pas la base de cet outil : tenu à sa mesure » to
the line. Two ways, both
printed by the gate (« analyse : ligne de base neuve : tsc (.cadence/analyse/tsc.json) — … ») and both kept by
`cadence run` when the gate is green: the line goes to the run's log, once, and to the detail of the `integre` state
(« … — à relire »), on the run's last line and in its state file — a run that adopts a tool never ends as a plain
`integre` (cadence's own ratchet uses the same way for a longer line or file, [qualite.md](qualite.md#length-is-reported-not-refused)):

- **A declared adoption, in an ordinary lot.** A commit of the lot carries, on a line of its message,
  `Analyse-adoption: <name>[, <name>…]`. The gate accepts for each named tool an entry of `analyse:` that did not exist at
  the start (or existed unchanged without its baseline) and its new baseline, and lets the lot change the `configs` of that
  tool, except a file a tool of the start already declares. The lot is otherwise free: it installs the tool (`package.json`
  and its lockfile, `pom.xml`, `pyproject.toml`), fixes code, and needs no plan at all — a project whose plan is kept by
  another tool (`plan:` of `cadence.yaml`) adopts the same way.
- **A `config: true` lot** of a native plan, as for any change of identity (rule 4); it touches only configs, baselines,
  tests and `package.json`/`package-lock.json` (root or subfolder, L1001: it may raise a tool's version), but no code:
  use it to rename a tool, raise it or change a threshold, not to adopt.

**An adoption is a pure addition.** Nothing the start of the lot judged loses its judge: removing or changing an existing
entry stays refused with or without the declaration, so renaming `tsc` to `tsc2` (« tsc (supprimé) »), a new `command` or a
new `baseline` path are still `config: true` matters, and a new tool cannot take the baseline path of an existing one.
When a tool of the start is gone, the refusal says so and no longer suggests an `Analyse-adoption` line that would
change nothing.

Why a line in the commit, checked by the gate: it needs no plan and no file that stays behind; it is written in the lot
that adopts, where the review reads it; a run integrates by fast-forward, so it stays in the history and
`git log --grep '^Analyse-adoption:'` lists every adoption of a repository with its commit; and without it the gate refuses
and names the line to write, so a baseline is never born by accident (a typo in `name`, an entry moved). Before the commit
exists, create the baseline with `cadence analyse --init` (no `--contre`).

## Changing a config without a native plan

Rule 4 lets a `config: true` lot change a tool's config, and only the native plan (`.cadence/raf.yaml`, or
the same file at its location before `raf migrate`) can declare one. A project whose plan is kept elsewhere (`plan:` of `cadence.yaml`: Jira, a CSV)
or that has no plan would never touch `tsconfig.json` again once it is in `configs`. There, and only there (no native
plan at the start of the lot), **a commit of the lot declares the change** on a line of its message:

```
Analyse-config: tsc[, <name>…]
```

For each named tool the gate then accepts, in an ordinary lot that is otherwise free (a TypeScript upgrade touches
`package.json` too):

- the files of its `configs`, changed, added or removed — except a file another tool of the start also declares, until
  that tool is named as well;
- its entry of `analyse:` changed under the same `name` and the same `baseline` path (`command`, `format`, `dir`,
  `report`, the `configs` list).

The gate prints each change with the commit that declares it, and `cadence run` keeps the line in its log and in the
detail of the `integre` state, like a new baseline:
« analyse : config changée : tsc — tsconfig.json (modifié) — changement déclaré par le commit 1a2b3c4 (Analyse-config: tsc) ».
A changed entry is printed field by field, old and new value, so a command switched off in a lot of code is read at
the gate: « cadence.yaml#analyse.lint (modifié : command « npx eslint -f json . » → « echo [] ») ».
Without the line the gate refuses and names it; `git log --grep '^Analyse-config:'` lists every declared change.

What stays refused, declared or not: removing a tool, renaming it, moving its baseline — each would free a baseline. In
such a project that is a decision of the lead, integrated by `cadence run --sans-porte`. The ratchet still judges the
lot: the baseline does not go up, so a config that brings existing files into the measure (a folder added to `include`)
passes only once what it finds there is fixed. With a native plan the line is ignored and the refusal stays: the plan
of the start decides, not the lot.

**Do not declare a dependency manifest in `configs`** (`package.json`, `pom.xml`, `pyproject.toml`): every later lot that
adds a dependency would be refused (with a native plan; without one, each would need its `Analyse-config` line). Keep thresholds and exclusions in a file of their own (`eslint.config.mjs`,
`ruff.toml`, `checkstyle.xml`, `pmd-ruleset.xml`) and name it on the command line of the entry where the tool allows it:
the command is part of the identity, so pointing it at another ruleset is refused.

## Where it runs

- **The gate of `cadence run`**: with an `analyse:` key, the gate plays `node <cadence>/scripts/analyse.mjs --contre <target>`
  after `porte.build` and before `porte.test`; a red analysis goes back to the same session like any red gate,
  with the violations named. A project with only `analyse:` and no build or test still has a gate. Just before the gate
  the run commits a formatting baseline frozen on the first pass ([Formatting](#formatting)). `cadence verify --gate`
  does not play it yet (nor did the waves, removed in 3.0.0).
- **In the session of a `cadence run`** (L840): the session may run `cadence analyse` itself — without option, `--init`,
  `--contre <ref>`, `--outil <name>`, `--help` — so that an adoption lot no longer stops on a question; `--ecrire`, `--migrer`
  and every other cadence or raf command stay with the lead (hook `v2/hooks/cadence-permise.mjs`, which reads a redirection
  such as `2>&1`, `>&2` or `&>/dev/null` as a redirection, never as a command separator). When the request or the
  plan's lot cites `cadence analyse`, the `analyse:` key or « analyse statique », this page is attached to the run as a
  piece to read before writing; a repository that declares `analyse:` gets the command named in the brief, without the piece, and so does a request or lot that already gives the exact command
  (`cadence analyse --init`, `--contre main`, `--outil eslint`; L1276) — the bare command or a placeholder (`--contre <ref>`) does not, nor does
  one next to `--ecrire` or `--migrer`. The brief then says where this page is, to read if needed.
- **A new test file named after a lot** (L1294): against a start (`--contre <ref>`), the whole check names each test file the lot adds whose name
  carries the id of a lot of the native plan (« analyse : fichier de test au nom d'un lot : test/panier-l12.test.ts (L12) : ranger ses cas dans le
  fichier de test du module touché, … »). It never refuses: the exit code does not change. A file that existed at the start is not named, even
  modified; without a native plan nothing is said; neither with `--outil`. The ids are the `id` field of each lot of the active plan, parsed as YAML
  where `raf` loads it (`plan:` or `plan.path` of `cadence.yaml`, else `.cadence/raf.yaml`; a plan kept by another tool, or an old
  plan left at its pre-3.1.0 place that nothing designates, gives none), in the tree judged and in every other worktree of the repository too (the main tree, a worktree the lead works in; same subfolder for a project
  kept in one): a lot that `raf add` just wrote there, not yet committed, counts. When `cadence.yaml` or the plan cannot be read, or holds what
  `raf` refuses (a `plan:` that is neither a path nor an object, an unknown `plan.` key, an empty `plan.path`, a plan whose root is not a map), and
  a new test file is to judge, one line says so instead of staying silent (« analyse : fichiers de test au nom d'un lot non vérifiés : .cadence/raf.yaml ne se lit pas (…) »).
  `cadence run` puts these lines in its log and in the detail of `integre` (« … — à relire »), and reads them again when it integrates: the plan
  may have changed since the gate. cadence's own ratchet (`scripts/qualite.mjs`) says the same. Code: `scripts/tests-de-lot.mjs`; test: `test/tests-de-lot.test.ts`.
- **The CI**: `npx cadence analyse --contre <the commit before the push>` (full-depth checkout), after the build — the
  [CI recipe](#the-ci-recipe) below, never `--contre origin/main`.
- **The weekly measure**: each lowering is a commit of `.cadence/analyse/`; `git log -p -- .cadence/analyse/` shows the
  frozen violations going down, and every `cadence analyse` line ends with « N violation(s), M gelée(s) ».

## The CI recipe

`--contre` names the **start** of what is judged. On a push to `main`, `origin/main` is the pushed commit itself: the
start is HEAD, each baseline is compared to itself, and a new violation committed with its baseline raised by hand in the
same commit passes (issue #72: `--contre HEAD` exit 0, `--contre HEAD~2` exit 1). Compare to the commit **before** the
push, `github.event.before`; on a pull request to its base, `github.event.pull_request.base.sha`. A new branch
(`before` is `0000…`), a force push whose `before` is gone and a manual run (`workflow_dispatch`) have no such commit: the
recipe then compares a branch to the default branch, and the default branch to its parent.

```yaml
on:
  push:
  pull_request:
  workflow_dispatch:
jobs:
  analyse:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - run: npm ci
      - name: cadence analyse
        env:
          AVANT: ${{ github.event_name == 'pull_request' && github.event.pull_request.base.sha || github.event.before }}
          DEFAUT: ${{ github.event.repository.default_branch }}
        run: |
          if [ -z "$AVANT" ] || [ -z "${AVANT//0/}" ] || ! git cat-file -e "$AVANT^{commit}" 2>/dev/null; then
            if [ "$(git rev-parse HEAD)" != "$(git rev-parse "origin/$DEFAUT")" ]; then AVANT="origin/$DEFAUT"
            else AVANT=$(git rev-parse --verify --quiet HEAD~1 || true); fi
          fi
          npx cadence analyse ${AVANT:+--contre "$AVANT"}
```

Without any earlier commit (the first commit of a repository) it measures against the baseline alone. **Never put
`.cadence/analyse/**` (nor `cadence.yaml` or a file of `configs`) in `paths-ignore`** of the workflow: a push that
changes only a baseline would then run no analysis at all, and a baseline raised alone would wait for the next push,
whose `before` already holds it.

**The recipe is the protection; the command only guards the last commit.** When the start of `--contre <ref>` is HEAD
and HEAD raises a baseline against its parent (a key higher, or absent from the parent), the command exits 1 with
« --contre … désigne le commit jugé lui-même » and the keys; a baseline born in HEAD is only said (it is not judged as
new there), and an unchanged or lowered baseline is judged as before. It compares HEAD to its first parent and to
nothing older: the command cannot know where a push begins, only the event says it (`github.event.before`). A push of
two commits, the first raising a baseline over a new violation and the second clean, passes with
`--contre origin/main` (code 0) and fails against the commit before the push (code 1). Keep the recipe above, never
`--contre origin/main` on a push. The fallback to `HEAD~1` (manual run, or a `before` the runner does not have) has the
same limit: it judges the last commit alone. A workflow with `concurrency: cancel-in-progress` has another hole: a cancelled run leaves its push unjudged,
and the next push, compared to its tip, passes a baseline it raised; compare to the last commit whose run succeeded instead, as cadence's own CI
does ([qualite.md](qualite.md#where-it-runs)). `test/analyse-contre-head-l811.test.ts` plays the case of the issue, the
push of two commits, and this recipe as written.

## Recipe per technology

One ordinary lot per project: install the tools, declare them, `cadence analyse --init`, commit with the adoption line.
`test/analyse-adoption-l801.test.ts` plays the TypeScript recipe below as written, against the real ESLint and tsc.

**TypeScript / JavaScript.**

```sh
npm i -D eslint typescript-eslint typescript
```

A typed config, to which the size rules of [qualite.md](qualite.md#the-four-tools-and-what-each-one-is-for) are added:

```js
// eslint.config.mjs
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['node_modules/', 'dist/', 'eslint.config.mjs'] },
  ...tseslint.configs.recommendedTypeChecked,
  { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } } },
);
```

Two entries in `cadence.yaml`:

```yaml
analyse:
  - name: eslint
    command: npx eslint -f json .
    format: eslint-json
    configs: [eslint.config.mjs]
  - name: tsc
    command: npx tsc --noEmit --pretty false
    format: tsc
    configs: [tsconfig.json]
```

Then freeze, commit with the adoption line, and check what the gate will play:

```sh
npx cadence analyse --init
git add -A
git commit -q -m "chore: adopt eslint and tsc" -m "Analyse-adoption: eslint, tsc"
npx cadence analyse --contre main
```

`tsconfig.json` is in `configs`: a later lot that changes it is a `config: true` lot of the native plan, or, without a
native plan, a lot whose commit says `Analyse-config: tsc` (the test plays both the refusal and the declared change).

Set `linterOptions.noInlineConfig` if you want `eslint-disable` refused by ESLint as well as counted. In a monorepo, one
entry per workspace (`dir`).

**Python.** `pip install ruff`; thresholds in a `ruff.toml` (`[lint] select = ["E", "F", "B", "C901", "PLR"]`,
`[lint.mccabe] max-complexity = 15`); entry `command: ruff check --config ruff.toml --output-format json --exit-zero`,
`format: ruff-json`, `configs: [ruff.toml]`; commit with `Analyse-adoption: ruff`.

**Java (Maven).** Declare `maven-checkstyle-plugin`, `maven-pmd-plugin` and `spotbugs-maven-plugin` in the `pom.xml` with
`failOnViolation`/`failsOnError` false (the ratchet judges, not the plugin), then one entry per report:
`mvn -q -B checkstyle:checkstyle -Dcheckstyle.config.location=checkstyle.xml` (`checkstyle-xml`,
`target/checkstyle-result.xml`), `mvn -q -B pmd:pmd pmd:cpd` (`pmd-xml`, `target/pmd.xml`; and `cpd-xml`, `target/cpd.xml`),
`mvn -q -B compile spotbugs:spotbugs` (`spotbugs-xml`, `target/spotbugsXml.xml`). Rulesets: [qualite.md](qualite.md#java-maven).
`configs: [checkstyle.xml, pmd-ruleset.xml]`, not the `pom.xml` (above): an exclusion written in the plugin's section of the
`pom.xml` is then not frozen, keep them in the rulesets. Commit with `Analyse-adoption: checkstyle, pmd, cpd, spotbugs`.

**C# (.NET).** Analyzers are on in the SDK: `<AnalysisLevel>latest-recommended</AnalysisLevel>` and
`<EnforceCodeStyleInBuild>true</EnforceCodeStyleInBuild>` in `Directory.Build.props`; entry
`command: dotnet build -p:ErrorLog=build.sarif%2Cversion=2.1 --no-incremental`, `report: build.sarif`, `format: sarif`,
`configs: [.editorconfig, Directory.Build.props]` (package versions in `Directory.Packages.props` or the `.csproj`).

**Anything else** that writes SARIF or the Checkstyle format (Semgrep, detekt, ktlint, golangci-lint `--out-format checkstyle`)
joins the same way; another format is a reader to add to `scripts/analyse.mjs` (`LECTEURS`).
