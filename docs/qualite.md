# Code-quality guard rails

What Checkstyle, PMD and Sonar do for a Java project, cadence does for its own code with four tools and a **ratchet**.
This page is also a recipe that does not depend on cadence: the same guard rails for TypeScript, Python, Java and shell,
to apply to any project (each project does it in a lot of its own).

## The four tools and what each one is for

| Tool | Question it answers | What it measures | Starting threshold |
|---|---|---|---|
| [ESLint](https://eslint.org) + [typescript-eslint](https://typescript-eslint.io) | Is this unit too big or too tangled to read? | `max-lines` (file), `max-lines-per-function`, `max-depth`, `max-params`, `complexity` (cyclomatic), `cadence/max-len` (code length of a line: a string, template, regex or JSX text counts as its 2 delimiters, a comment as nothing, the rest of the line counts; one finding per column over the limit, so a long line that grows makes the measure go up; `max-lines` and `cadence/max-len` are [reported, never refused](#length-is-reported-not-refused)) | 400 lines per file, 80 per function, depth 4, 5 parameters, complexity 15, 160 columns |
| [eslint-plugin-sonarjs](https://github.com/SonarSource/SonarJS) | Is it hard to *follow*? | `sonarjs/cognitive-complexity` (nesting weighs more than a flat `switch`) | 15 |
| [knip](https://knip.dev) | Is something there that nobody uses? | unused files, exports, types, dependencies and binaries | none: any finding counts |
| [jscpd](https://github.com/kucherenko/jscpd) | Was this block copied? | duplicated blocks across files | 8 lines and 70 tokens |

Blank lines and comments do not count towards the length rules. The configuration is in `eslint.config.mjs`, `knip.json`
and `.jscpd.json`. `jscpd` fails on a `path` that does not exist: keep the list in `.jscpd.json` to the folders the
project really has.

Besides the size and complexity rules, ESLint runs `typescript-eslint` recommended and `eslint-plugin-sonarjs` recommended
(what PMD does for Java: code smells, identical conditions, empty catches, unsafe regular expressions), and
`@typescript-eslint/naming-convention` on variables (camelCase, UPPER_CASE or PascalCase), functions (camelCase or
PascalCase) and types (PascalCase) — the equivalent of Checkstyle's naming checks; properties are not checked, they
follow external formats (YAML, JSON, APIs). Four sonarjs rules are off: `no-nested-template-literals` and
`no-nested-conditional` (several hundred findings each, too many to freeze usefully), `no-os-command-from-path` (a false
alarm for a CLI that runs `git` and `npm`) and `todo-tag`. The findings of the other rules on the existing code were
frozen in the baseline by the config lot L823.

What each tool reads:

| Tool | Reads | Does not read |
|---|---|---|
| ESLint | `src/`, `bin/`, `scripts/`, cadence 2 (`v2/src/`, `v2/bin/`, `v2/hooks/`, the Node scripts of `v2/scripts/`) and the hooks of the Claude Code plugins (`plugins/*/hooks/`) | the tests (`test/`, `v2/test/`), the `*.d.mts` declarations |
| knip | `src/`, `scripts/`, `bin/`, and cadence 2 (`v2/src/`, `v2/bin/`, `v2/hooks/`, the Node scripts of `v2/scripts/`, `v2/test/`); the tests are entry points, so what they import is not reported as dead | `plugins/`, the `*.d.mts` declarations, the dependencies of `v2/package.json` (v2 is read as part of the root package) |
| jscpd | `src/`, `scripts/`, `bin/`, `v2/src/` (tests and `*.d.mts` ignored) | `v2/bin/`, `v2/hooks/`, `plugins/` |

The shell and PowerShell scripts of `v2/scripts/` are read by none of the three tools. Widening what a tool reads
changes its configuration, so it is a config lot of its own (see the ratchet below), with the new findings frozen at
their exact measure: L1102 did it for cadence 2 (ESLint on `v2/bin/`, `v2/hooks/` and `v2/scripts/*.mjs`, knip on all of
`v2/`). knip reads `v2/` from the root `knip.json`, not as a knip workspace, so that the files whose `@public` tags the
ratchet counts stay the root `project` globs; `v2/src/cli.ts` is a production entry because `v2/bin/cadence2.js` loads
it through `../dist/cli.js`. `test/qualite-perimetre-v2-l1102.test.ts` lists the files on disk and fails when one of them
is left out.

## The ratchet

Putting a threshold on existing code turns hundreds of findings red on day one, and the usual answers are bad: raise the
threshold until it means nothing, or sprinkle `eslint-disable`. The ratchet keeps the thresholds honest instead:

1. `node scripts/qualite.mjs --init` measures once and writes `qualite-baseline.json`, a flat map sorted by key,
   versioned with the code. A key is `tool|file|rule` (`eslint|src/plan/plan.ts|max-lines`, `knip|src/plan/audit.ts|exports`,
   `jscpd|src/plan/plan.ts`) and its value a count. Two metrics have a `…|total` or `…|lignes` twin that sums the figures:
   for ESLint, every key has a `…|total` (the sum of the figures measured, a file of 1397 lines records 1397, three
   functions of cognitive complexity 463, 20 and 18 record 501), and for jscpd every file has a `…|lignes` (the lines
   of the duplicated blocks that touch it). A function that grows without passing the worst of its file, or a new
   function that replaces a small one, makes the sum go up: the count alone would not see it.
2. `npm run qualite` measures again and compares key by key. A key that is **higher** than in the baseline, or absent from
   it (a new file, a rule never broken before), makes the command fail (exit 1) and names it with its old and new value.
   The existing code passes; nothing can get worse; a touched file can only go down. The length of a line or of a file is the
   exception: its rise is printed and the command still exits 0 ([below](#length-is-reported-not-refused)).
3. A measure that went **down** passes, with a reminder. `npm run qualite:cliquet` (`--ecrire`) writes the gain into the
   baseline — and refuses, leaving the file untouched, if anything but a length got worse. `--init` refuses to run when the baseline
   exists: the baseline never goes up, it is only ever lowered.
4. A tool that crashes or whose output cannot be read fails the command (exit 2); it never counts as « zero finding ».
   A tool killed by a signal (ESLint by SIGSEGV under load) exits 128 + n instead (139), and is not replayed by the
   script: the gate of `cadence run` replays the whole command once and notes it ([porte.md](porte.md), L932, L1026).
   A missing baseline also exits 2, and says how to create it.

Counts, not line numbers, are compared: moving code inside a file does not move anything.

### Length is reported, not refused

The length of a line (`cadence/max-len`) and of a file (`max-lines`) never refuses a lot (L1308, D-136): on 30-12 L1266 was handed back
because the columns over 160 in `v2/src/run/run.ts` went from 1007 to 1011, and a variable had to be renamed to get in. A rise is added to the
output, whatever the verdict (a refusal prints it too, above its causes: they stay in the last lines, the ones `verify --gate` shows), and does
not change the exit code. When the gate of `cadence run` is green, each rise the lot made goes to
the run's log and to the end of the detail of its `integre` state (L1330). The baseline does not follow a rise, so the gate of every later lot prints
it again, marked « fichier que ce lot ne touche pas » when the lot leaves the file alone, or « pas plus long qu'au départ du lot » when the lot touches it
without making it longer than at its start (ESLint judges that file's start content). A rise marked either way does not go to the run's log; one the lot
wrote into its baseline always does:

```text
À surveiller : 1 hausse(s) de longueur (ligne ou fichier), signalée(s) sans refuser :
  eslint|v2/src/run/run.ts|cadence/max-len|total : 1007 → 1011
```

- Everything else still refuses: dead code (knip), duplicates (jscpd), cyclomatic and cognitive complexity, depth, parameters, the length of a
  **function** (`max-lines-per-function`), directives, the other ESLint rules.
- The baseline does not follow the rise: `--ecrire` and `--migrer` keep the former value of that key (none when it had none) and lock the other
  gains; a move carries the length of the file to its new name, but the total of a length rule never goes up. So the rise stays reported on every run until the length comes back down. Only a config lot writes its exact measure, lengths included.
- A length raised by hand in the baseline is reported against the start of the lot, not refused, even on a new file still under the threshold.
  When the file measures less than what was written, the line says so: `424 → 900 — écrit dans qualite-baseline.json, la mesure est 424`. The checks described below (credit of a
  new file, new file above its measure, exact measure of a config lot, credited keys of a pushed range) skip the length keys too.
- The rule is the script's, so it is the same at the gate, at the integration, in the CI and at the publication. `cadence analyse`, the
  ratchet of the other projects, is not concerned: it judges the rules each project declares ([analyse.md](analyse.md)).

**Moving or splitting a file** (a 3000-line file cut into three modules, a function moved to its own file) is the one
legitimate way to get new paths in the baseline, and it has its own command: `node scripts/qualite.mjs --migrer --contre
main`. It measures, and rewrites the baseline only if (a) no key of a file that **existed at the start of the lot** went
up, (b) the total of every measure over all files (sum of the `…|total`, `…|lignes` and knip counts per tool and rule)
did not go up, and (c) every **new file** that carries a figure is credited by a source (L477); a length beyond these limits is reported and not written. A new file's source is the
file of the start of the lot whose content it takes: at least 50 % of the new file's non-empty lines (edge spaces
trimmed) were in that file at the start (`git show`) **and have left it since**; the source with the most such lines
wins. For each source and each tool-rule, the sum of its new files must not exceed what the source lost since the start
(the sum over its keys of the start's value minus the current one, floored at 0): an equal sum passes, so a pure rename
or a function moved whole passes, one figure more does not. A new file with no source (rewritten code, no kinship, a
copy that leaves its source intact, a source merely fixed) gets no credit and pays its defect: the refusal names it, says
« fichier neuf : au-delà de ce que sa source a perdu » and gives the nearest source (the linked one, or under the 50 %
threshold the file of the start that lost the most of its lines, with that share: `source la plus proche : src/cli.ts,
46 % de ses lignes en viennent (lien à partir de 50 %)`) or « aucune source » when no file of the start lost a single
one of its lines. No option replaces this link. The credit is recomputed from the start of the lot at each call and never stored, so a piece already
accepted stays accepted while it does not grow, and two successive `--migrer` whose pieces exceed the loss are refused at
the second. The same rule is what `--contre` applies to the baseline of the lot, so a migrated baseline passes the gate
and the CI, and a hand-edited one does not. A key of a new file left in the baseline after the file was renamed, deleted
or rewritten down to nothing (the file measures 0 on that key, the gain is not locked yet) does not count as a raised
baseline: it blocks neither `--ecrire` nor the next `--migrer`, and a file that grows back under that key is judged by
its content. The gate itself (`--contre`, no write mode) still refuses any key of a new file above its measure, gain not
locked or key forged under the start's total (nothing tells them apart, nothing is stored): a new file enters `main` at
its measure, otherwise it could grow back to its key in the next lot. `npm run qualite:cliquet -- --contre main` (or
`--migrer`) locks it. While the file still measures something, its key is judged at the value written in the baseline, not at the
measure: a key raised by hand above what its source lost is refused even when the file measures less (it would otherwise
let the file grow in the next lot), and a migrated piece that got lighter stays covered (the integration's check, which has no measure, still refuses a committed key whose file is not in the
commit: lock the gain before committing). It needs `--contre` (the files that « existed » are those of the start of the
lot) and exits 2 without it. Without a `qualite-baseline.json` at the start (the lot that adopts the tools with `--init`),
`--migrer` refuses (exit 1) and says so; the gate compares nothing, as before. When git cannot give a file of the start
(shallow clone, no merge-base, git in error, or slower than `QUALITE_GIT_DELAI_MS` milliseconds, 60 s by default), both
exit 2 naming the file and the reference; a missing git fails at the merge-base, before any file is read, and names the
reference alone: never a false refusal. Git is read only when a new file carries a positive figure, one `git show` per
file of the start at most, cached.
The way out of a finding is to fix it and lock the gain. Two other ways would also lower the measure without fixing
anything, and the ratchet closes them:

- **A directive**: `eslint.config.mjs` sets `linterOptions.noInlineConfig`, so an `eslint-disable` comment disables
  nothing (ESLint reports it, and the ratchet counts that report under `analyse`). The directives that the tools cannot
  refuse (`jscpd:ignore-start`/`-end`, knip's `@public`/`@internal` tags) and any `eslint-disable` comment are counted per
  file under `directive|file|name`, so adding one makes the measure go up like a new finding. Only the files the tool
  concerned analyses are read (the files ESLint linted, the sources jscpd scanned, knip's `project` globs minus `ignore`):
  a directive in a file the tool does not read disables nothing and is not counted.
- **A threshold or an exclusion**: under `--contre`, every file the tools read must be byte-identical to the start of
  the lot — present, absent or changed the same way (exit 1 otherwise, naming each one as `nouveau`, `supprimé` or
  `modifié`). That is not only the three files this repository uses: ESLint 9 loads `eslint.config.js` **before**
  `eslint.config.mjs` (then `.cjs`, `.ts`, `.mts`, `.cts`), knip reads `knip.json`, `knip.jsonc`, `.knip.json`,
  `.knip.jsonc`, `knip.ts`, `knip.js`, `knip.config.ts`, `knip.config.js` and `package.json#knip`, jscpd reads
  `.jscpd.json` and `package.json#jscpd`, and knip as jscpd respect `.gitignore`. Changing a threshold is a decision of
  the plan, delivered alone; a lot judged by those thresholds cannot move them. The lot that adopts the tools (no baseline at its start) introduces its configs freely.
  The comparison also covers what knip and vitest read: `vitest.config.*`, `vitest.workspace.*`, `vite.config.*` (all of
  `ts`, `mts`, `cts`, `js`, `mjs`, `cjs`), `tsconfig.json`, every nested `.gitignore` (at the start of the lot or now;
  `node_modules` and `.git` are not walked; an untracked one that another `.gitignore` rule already ignores, such as the `types/.gitignore` Claude Code generates, is not counted, while one that ignores itself with `*` is, and so is one that a
  negation pattern such as `!.gitignore` keeps un-ignored), and in `package.json` the keys `scripts`, `main`, `bin` and `exports` next to
  `knip` and `jscpd` (knip finds its entry points there).
  **A config lot** (L586): a lot that the lead declares with `config: true` in the plan (`raf config <lot>`, which reads the key back as the gate does, [raf.md](raf.md); L827) may change
  those files, otherwise a threshold or `vitest.workspace.ts` could never be delivered. The declaration is read from the plan
  **at the start of the lot** (`.cadence/raf.yaml`, else `docs/plan/raf.yaml`; the lot is found from its branch
  `cadence/<wave>/<project>--<lot>`), so a lot cannot exempt itself, and it applies to that lot only. In exchange the lot
  touches only config files, `package.json` and `package-lock.json` at the root or in a subfolder (`v2/`: raising a tool moves
  its lockfile — L1001; a code lot is still judged on the `package.json` keys above), tests (`test/`, `*.test.*`, `*.spec.*`) and the usual bookkeeping (`qualite-baseline.json`,
  `CHANGELOG.md`, `docs/`, `.cadence/`, and in `changelog.d/` its own fragment only: `changelog.d/<lot>.md`, or `<lot>` with
  `/` written `__` — L770); any other file is refused by name, the fragment of another lot or `changelog.d/README.md` included — committed, modified or new and not ignored,
  a rename counted on both of its paths; untracked symbolic links are not counted (the waves laid some in their worktree until 3.0.0). Every other measure of the ratchet (findings, directives, the baseline that cannot go up) still judges it.
  **At the integration gate** (L613) the branch carries no lot name, so the config lots are recognised by their commits instead:
  a changed config is accepted when every commit since the start that touches it cites, in its scope (`feat(L586): …`,
  `feat(L1,L2): …`), only lots the plan at the start declares `config: true`. A config that one commit of a code lot (or of an
  unknown lot, or with no scope) also touches, or that is modified without a commit, stays refused; a commit of a config lot that touches
  code is refused by file name, like on the lot's own branch; such a commit writes only the fragment of a lot its scope cites.
  **A pushed range** (L1051, the CI only: `--contre <start> --plage`): the range holds the lead's plan commits and several lots,
  each of which passed its own gate, so it is judged lot by lot. Each commit sees the plan its lot's gate saw. The first one sees the plan at
  the start; a commit whose scope cites no lot (`plan: L5 ajouté, config: true`, the lead's) and that touches the plan makes the
  commits after it see the plan of its own tree. A commit that cites a lot changes nothing to what it sees, so a lot still cannot
  exempt itself, not even in an earlier commit of its own. When the range also holds other lots, a code file that a config lot
  touched and then put back as it was (its content before its first commit equals the one after its last) is not counted, even if
  another lot changed that file in the range; and what each run of consecutive config-lot commits raised in the baseline (its last
  commit's baseline minus the one before its first, key by key) is credited to the start, but only if each credited key equals the
  exact measure of that last commit's tree (the rule L824 of its gate, replayed by the CI: the commit is checked out in a throwaway
  worktree with the tools of the pushed tip, about 20 s per run that raises the baseline). A baseline raised by hand in a config lot's
  commit, with no code or rule behind it, is refused, the key named `base → measure`; a measure that cannot be taken exits with code 2,
  never a credit. A tool upgrade later in the range can make that old measure differ: the run is then refused, write its baseline again
  in the lot that upgrades the tool. Any other rise, a code lot's included, stays refused. Without `--plage` (the gates) none of this applies: the plan is
  read at the start only, and a code commit in the range closes the way to a rise (L824). The refusal names the plan it read
  (« — plan lu à main (1a2b3c4) » or « — plan lu à 5e6f7a8 (commit de plan de la plage) », L928).
  **The lot is judged on its net diff** (L826): a file counts only if it still differs from the start (`git diff` from the
  merge-base, plus new untracked files). A commit that puts a doc or code file back as it was at the start (a revert, a
  `fix(L1): …` that undoes it) is enough, with no squash; the refusal names only the files of the net diff.
  **A config lot may raise the baseline** (L824), but only to the **exact** measure of its tip: a new rule or a lower threshold
  makes existing code count, and a lot that cannot touch code could otherwise never be delivered. The baseline must then equal
  the measure key by key (no key missing, none extra, no value above or below: no margin; the length keys are not compared, L1308); any difference is refused and
  listed as `key : baseline → measure`. `npm run qualite:cliquet -- --contre main` in such a lot writes the measure as it is.
  The lot is the one of the branch (`cadence/<wave>/<project>--<lot>`); without a lot in the branch name (the gate of a
  `cadence run`, the integration gate) every commit since the start must cite only `config: true` lots (commits that touch
  only `.cadence/` are neutral, and so are commits none of whose files is left in the net diff — L826: a code commit undone by a
  revert) and nothing but `qualite-baseline.json` may be uncommitted: one commit of a code lot whose change remains in the
  range closes the way, since the measure of the tip would carry its code, and so does a commit that lists no file (a merge,
  whose resolution `git log --name-only` does not show, or an empty commit). A lot without `config: true` keeps the refusal of
  any rise, and a config lot still touches no code (rule above).
- **A hidden path**: `.git/info/exclude` is not versioned, so it cannot be compared to the start of the lot. When it holds
  a pattern (a line that is neither blank nor a comment) the command adds a warning to its output, success or refusal,
  naming the first three patterns. It does not fail: that file legitimately holds local paths.

A tool missing from `node_modules` (a fresh clone without `npm install`) exits 2 with « eslint est absent de node_modules :
lancer « npm install » », instead of the JSON error the empty output of a node that could not start used to give.

**When the start of the lot has no baseline yet** (the lot that introduces the ratchet, while `main` moves under it):
the baseline measured at the start no longer matches the code once `main` is merged or the lot rebased, since `main`'s
own commits changed the figures, and the gate would hand back code the lot did not write. There is nothing to not
exceed in that case, so `node scripts/qualite.mjs --init --contre main` re-measures at the rebased tip and rewrites the
baseline (`--init` refuses as soon as `main` has a baseline: from then on `--ecrire` and `--migrer` are the only ways).
The refusal itself says so: when the start of the lot has no baseline, the list of measures that got worse ends with
that command.

**Integration of a lot rebased on `main`** (L977): a lot often locks gains it did not make (`--ecrire` writes every key that went
down, `main`'s unlocked gains included); when `main` then changes that file again and keeps its own value, git keeps the lot's line at the
rebase and the gate hands the lot back for code it never touched (30-11, L976 and L975: `src/perf/perf.ts` 756 in the lot, 757 in `main`).
`node scripts/qualite-fusion.mjs --contre main` rewrites the baseline key by key against the start's (after a rebase, `main`'s tip),
without measuring for it: a key of a file the lot does not touch (its net diff since the start, as `--contre` reads it) takes `main`'s value (absent
there: removed), a key of a file it touches keeps the lot's value but never above `main`'s, and a key of a new file keeps the lot's. A key at 0
is removed; nothing else changes, so a real step back (a measure above `main`'s value, or above what the lot locked on its own files) stays
red at the gate, except a length, reported. The command itself measures the lengths, and only them (ESLint alone, on the files of the start the
lot touches), and prints under « À surveiller » what the merged baseline holds above `main`'s and the measured lengths above it that the gate would
give to the lot, whether or not the lot wrote them in its own (L1330); it exits 0, and says so when it cannot measure. A config lot (L824) keeps its baseline, the exact measure of its tip. `cadence.yaml` declares the command under
`run.regenerate`, so `cadence run` plays it before each gate, hence after each rebase, and commits what it changes. Measuring everything again after the
rebase would also cover a file both sides touched, at the cost of a second measure per gate; the key-by-key merge covers both cases seen.

The baseline is also the project's list of cleanups: each cleanup lot is measured by what it removes from it.

## Where it runs

- **The gate**: `cadence.yaml` declares `porte.build: npx tsc --noEmit && node scripts/qualite.mjs --contre main`. The
  build runs before the tests ([porte.md](porte.md)); a worse measure (a length excepted, here as in the CI and at the publication) hands the lot back as a « build » finding,
  and the session is told the exact command.
- **The CI**: `.github/workflows/tests.yml` runs `npm run qualite -- --contre <the last verified commit>` after the typecheck (the checkout is
  full-depth, tags included), and `prepublishOnly` runs it too (in `publish.yml`, only when the CI is not already green on that code, L1305). It is no longer played inside
  vitest. On a push to `main`, `origin/main` is the pushed commit itself: `--contre origin/main`
  compared the baseline to itself, and a worse measure committed with its baseline raised by hand passed (issue #72, L822). The commit before
  the push (`github.event.before`, the [analyse recipe](analyse.md#the-ci-recipe)) is not enough here: the workflow cancels a run when the next push
  arrives (`cancel-in-progress`), so a push A that raises the baseline, cancelled, then a clean push B compared to A's tip passed; a red run followed
  by a clean push passed the same way, and a force push has no `before`. The start is the last commit of the branch, a strict ancestor of HEAD, whose
  run of this workflow succeeded (`gh api …/actions/workflows/tests.yml/runs?branch=…&status=success`, `permissions: actions: read`). When the API
  gives none (outage, new branch, rewritten history): the default branch for another branch; for the default branch, the pushed range
  (`github.event.before`, when it is a strict ancestor of HEAD), else the parent; no parent: the baseline alone. The last `v*` tag is no longer
  used (L1051): its range held hundreds of commits and config lots its plan did not declare yet, and main stayed red. Whatever its length, the
  range is judged with `--plage`, lot by lot with the rule of their gates (config lots above). Every fallback writes a `::warning::` annotation
  (L955), shown in the run summary: its cause (`gh api` failed, or no green run of the branch is an ancestor of HEAD) and the reference taken, so an
  API outage no longer passes for a normal ratchet. With a green run found, the log says `Dernier run vert : <sha>` and nothing is annotated.
  `test/qualite-ci-avant-l822.test.ts`, `test/qualite-ci-config-l1051.test.ts` and `test/qualite-ci-repli-l955.test.ts` play the step as written, with a fake `gh`.
- **A stale `origin/main`** (L645): `--contre origin/<branch>` refuses with « origin/main est en retard de N commits sur main » when the local branch has commits `origin/<branch>` lacks, before measuring: the merge-base would be older than the start of the lot. Without a local branch of that name (the CI) nothing is checked.
- **A new test file named after a lot** (L1294) is named by the ratchet, never refused: see [analyse.md](analyse.md#where-it-runs).

## Recipe for another project

The same ratchet, for any tool and without copying this script, is `cadence analyse` and the `analyse:` key of `cadence.yaml`
(L801): one command per technology, a baseline per tool, played by the gate of `cadence run` — see [analyse.md](analyse.md).
The recipe below stays the reference for the thresholds and the rulesets of each language.

Do it in one lot per project: install, configure, `--init`, wire into the gate and the CI, commit the baseline.
`scripts/qualite.mjs` is generic apart from its three readers (`lireEslint`, `lireKnip`, `lireJscpd`): copy it, and
change `mesurer` to the tools of the project. Whatever the language, a tool joins the ratchet once its report is turned
into `tool|file|rule → count`.

### TypeScript / JavaScript

`npm i -D eslint typescript-eslint eslint-plugin-sonarjs knip jscpd`, then copy `eslint.config.mjs`, `knip.json`
and `.jscpd.json` of this repository and adapt `files`, `entry`, `project` and `path`. Add the `qualite` scripts to
`package.json`. In a monorepo, run the measure per workspace and prefix the keys with it.

### Python

| Role | Tool | Command |
|---|---|---|
| complexity and size | [ruff](https://docs.astral.sh/ruff/) | `ruff check --select C901,PLR0912,PLR0913,PLR0915 --output-format json` (`C901` is McCabe, `PLR0913` too many arguments, `PLR0915` too many statements); threshold: `[tool.ruff.lint.mccabe] max-complexity = 15` |
| complexity, maintainability | [radon](https://radon.readthedocs.io) | `radon cc -j -n C src` (blocks of rank C or worse), `radon mi -j -n B src` |
| dead code | [vulture](https://github.com/jendrikseipp/vulture) | `vulture src --min-confidence 80` |
| duplicates | jscpd, which also reads Python | `format: ["python"]` in `.jscpd.json` |

### Java (Maven)

| Role | Tool | Where |
|---|---|---|
| size and complexity | [Checkstyle](https://checkstyle.org) | `maven-checkstyle-plugin` with `FileLength`, `MethodLength`, `NestedIfDepth`, `ParameterNumber`, `CyclomaticComplexity` in the ruleset |
| smells, cognitive complexity, dead code | [PMD](https://pmd.github.io) | `maven-pmd-plugin`, rules `CognitiveComplexity`, `CyclomaticComplexity`, `UnusedPrivateField`, `UnusedPrivateMethod`, `UnusedLocalVariable` |
| duplicates | PMD CPD | `pmd:cpd-check` (`minimumTokens` 100 to start) |
| probable bugs | [SpotBugs](https://spotbugs.github.io) | `spotbugs-maven-plugin`, `check` goal |

Both Checkstyle and PMD write XML reports (`target/checkstyle-result.xml`, `target/pmd.xml`): count the violations per
file and rule from them. Bind `check` goals to the `verify` phase so that `mvn verify` is the gate's build command.

### Shell

[shellcheck](https://www.shellcheck.net): `shellcheck -f json1 scripts/*.sh`, one key per file and code (`SC2086`…).
Shell has no complexity rule: keep a script small, and move logic into a language that has the tools above.

## Choosing the thresholds

Start from the table above, measure, and fix the baseline **where the code is**: a threshold chosen to fit the existing
code is not a guard rail. Lower a threshold only when the baseline for it is empty or near, and never raise one: a
threshold that goes up is a decision, written in the plan.

The simplification audit of L461 (dead code, copies, how to split the three largest files, each point with the tests that protect it and its measure) is in [docs/mesures/audit-simplification-l461.md](mesures/audit-simplification-l461.md).
