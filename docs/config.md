# Where cadence writes, and where a gate is declared

Two questions the other pages answer in pieces: which folders does cadence write to, and where do you switch a gate on? This page puts each answer in one place and points to the page that holds the detail.

## Where cadence writes

Four folders, on two user-level roots.

| Folder | What it holds | Versioned | Moved by |
|---|---|---|---|
| `.cadence/` in the repository | the plan (`raf.yaml`, its notes), `archive/` | yes (the plan is the project's history) | `plan:` in `cadence.yaml` ([raf](raf.md)) |
| `.cadence/runs/<wave>/` in the launch folder | the state of a wave of a version before 3.0.0 (`wave.json`, `journal.log`, its worktrees) and `.cadence/corrections.json`, the cache of `cadence corrections` | no: nothing writes `runs/` any more and nothing adds it to `.git/info/exclude` (L852); a folder an older version left can be removed by hand | — |
| `~/.cadence/orchestrate/` | what every session of the user shares: `slots/` (session slots), `holds/` (sessions started by hand), `waiters/`, `hud-context/`, `hud-quota.json` (the weekly quota the band publishes, L700); `waves/` and `worktrees/` are what the waves left before 3.0.0; the folder keeps its name in 3.1.0 (cadence-hud and the users' scripts read it) | no, outside any repository | `CADENCE_HOME` (replaces the whole folder) |
| `~/.local/share/cadence/` | the copies of cadence in service (`npm run service`, [how it works](fonctionnement.md#3-putting-cadence-itself-in-service)), the notes of the copies that live commands hold (`tenues/`, L1389) and, under `$XDG_DATA_HOME/cadence/references/`, the reference documents of `cadence ref add` | no | `XDG_DATA_HOME` for the reference documents; `references.dir` in `cadence.yaml` for their folder ([below](#references-cadence-ref-and-cadence-run), [ref](ref.md)) |

`CADENCE_HOME` does not move `~/.local/share/cadence`: the two roots are independent. The copies in service are cleaned by `npm run service` itself (it keeps the copy in service, the 3 before it and those a live command has loaded, [fonctionnement](fonctionnement.md#3-putting-cadence-itself-in-service)); a lot's worktree left by a wave before their removal (L850) is removed with `git worktree remove <path>` then `git branch -D <branch>`, the commands `cadence lead tour` prints. `session.clean` ([session](session.md)) lists working files of *your* project; it is not a list of cadence's state.

## Where a gate is declared

A gate is a check that sends a lot back instead of letting it through. It is declared in one of two places: **the plan** (a date from which it applies) or **`cadence.yaml`** (a key). `cadence run`, `cadence verify --gate`, `raf done` and the hooks read both and apply what they find; they declare nothing of their own. The gates only the waves played (pre-check, mockup, back-end sheet, edge-case probe, code without a test) left with them (L855): their keys are unknown under [`porte:`](#the-gate-key-porte-formerly-orchestrate).

| Gate | Declared with | In | What it refuses |
|---|---|---|---|
| Code review | `reviewSince`, written by `raf review enable` | plan | `raf done` on a lot with commits whose review is not recorded ([raf](raf.md)) |
| UX review | `uxSince`, written by `raf ux enable` | plan | `raf done` on a `--visible` lot with no UX review ([news](news.md)) |
| Tests | `porte.test` (with `testReplay`, `testRelated`; `run.fastGate` for `cadence run`) | cadence.yaml | a run whose suite is red: it goes back to its session for a correction; with `run.fastGate`, only the touched tests, the full suite at the delivery gate ([below](#fast-gate-during-a-run-runfastgate)) |
| Build | `porte.build` | cadence.yaml | a lot whose build or typecheck is red, played before the tests |
| Static analysis | `analyse` | cadence.yaml | a run whose code adds a violation to a declared tool (ESLint, tsc, ruff, Checkstyle, PMD, SpotBugs, SARIF) above its versioned baseline, or raises that baseline: played by the gate of `cadence run` between build and tests ([analyse](analyse.md)) |
| Documentation | `docs.sync` (with `docs.since`) | cadence.yaml | a lot that changes code without touching the documents the rule names; acknowledged by `raf docs-ok <lot> --reason` ([news](news.md)) |
| Documents to reread before a version | `docs.release` | cadence.yaml | `cadence release` when a source of a document changed since the latest version and the document neither changed nor was confirmed (`cadence docs confirm <doc> --reason`) ([releasing](releasing.md#documents-to-reread)) |
| Plugin eval cases | `evals` | cadence.yaml | `raf done` on a lot whose work commits touch a file the key ties to an eval case while that case has no green verdict for the current content of its files; run `cadence eval <lot>`, `--force` only warns ([releasing](releasing.md#replaying-the-cases-of-a-lot-before-raf-done)). A malformed key is refused by the gate that validates `cadence.yaml` and by `raf done` itself, never read as « no case » |
| File bounds | `bounds` | cadence.yaml | nothing refuses on its own: the writer is told the limit ([below](#file-bounds-bounds)); a file over its bound is caught by the test the entry declares, in the targeted gate |

Two keys do not add a gate, they say **where the gate is played**: `porte.gate.host` (and `gate.install`, `gate.refs`) plays the build and the tests on another machine through ssh ([remote gate](remote-gate.md)); `verify.inPlace` chooses, for `cadence verify --gate`, between the main tree and a throwaway copy ([deliver](deliver.md)). `gate.install` is also played by the local gates, once in the worktree of a `cadence run` and in the throwaway copy of `verify --gate` ([L1377](remote-gate.md#gateinstall-on-this-machine-l1377)). `porte.gate.overflow` (L639, instead of `host`, never with it) keeps `gate.host` meaning « the gate is played on the host »; since 3.0.0 it and `gate.maxParallel` are read but do nothing, and no gate waits for a gate slot ([remote gate](remote-gate.md#no-gate-waits-for-a-gate-slot-l768)).

## The gate key: `porte:` (formerly `orchestrate:`)

Since L855 (removal of the waves, R6) the gate's key is `porte:`; its former name `orchestrate:` is refused since 3.1.0 (L1040). It keeps what is still read outside the waves: `test`, `build`, `testReplay`, `testRelated`, `worktreeDeps`, `worktreeFiles`, `gate`, `accept` (`cadence spec green` and `spec reseal`), `prodAccess` (`cadence run`), `verdict` (the pre-push of a read-only plan), `push` (`ci`: the main branch goes without a verdict when its CI plays every push, [porte](porte.md#the-main-branch-judged-by-its-ci-push-ci-l1354)), `spec.dir` (the screen sheets) and `continue` (`cadence suivant`).

- **The old name is no longer read since 3.1.0 (L1040).** Read under L855 with a warning, `orchestrate:` now **refuses** the gate (`cadence verify --gate`, the gate of `cadence run`, `cadence config set`, and the pre-push, which refuses the push of a branch, verdict or not — `CADENCE_PUSH_UNGATED=1` still overrides): `cadence.yaml : orchestrate: (ancien nom de porte:) n'est plus lue depuis 3.1.0 : la porte est refusée plutôt que jouée sans test ni build — cadence migrate la renomme porte:`. Read as empty, the gate would have passed with no test and no build. The readers that do not judge say it instead of going silent (L1040/t1): `cadence lead tour` prints `porte refusée, cadence.yaml : …` on the project's line (and `parité porte ↔ CI non vérifiée : …` when the project has workflows), `cadence suivant` skips the project with that reason. Run `cadence migrate`. With both keys the gate is refused too, never read from one of them: merge them by hand under `porte:`, then remove `orchestrate:`.
- **`cadence config set`** stops on a project still under `orchestrate:`, before any write, with the same reason; `orchestrate.<key>` is always skipped, with the `porte.<key>` to set instead.
- **An unknown key warns, it is never refused**: the wave keys (`precheck`, `maquette`, `fiche`, `probe`, `review`, `escalation`, `effort`, `timeouts`, `worktrees`, `testGate`…) and `spec.render` are ignored and named on the same line. A known key with a wrong value is still refused (`porte.prodAccess : true ou false attendu`).
- **`cadence migrate`** (same as `raf migrate`) renames the key in the text and removes the unknown keys with the comments right above them; every other line and comment stays. It re-reads the result and refuses, changing nothing, when the gate would not read the same: both keys present, `orchestrate:` written on one line (`{ … }`). `--dry-run` prints what it would do. A repository without a plan only migrates the key. Its commit does not replay the full gate at the push: the gate resolves the same before and after, so the commit takes the verdict of the sha below ([deliver](deliver.md), L1031).
- **The project's tests that read the old key `orchestrate`** (L999) would turn red once the key is renamed: `cadence migrate` names each of them on stderr, `path:line` and the line (`⚠ 1 fichier(s) de test lisent la clé orchestrate de cadence.yaml … faites-leur lire porte`), and migrates anyway. A test file is `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py|go`, or any file under a `test/`, `tests/`, `__tests__/` or `spec/` folder; a line counts when it has the old name `orchestrate` as a word of its own (`config.orchestrate.test`, `['orchestrate']`), to be read as `porte`. A whole comment line (`//`, `#`, `<!--`, `/* … */`, a JSDoc ` * …` line, or a line inside a `/* … */` block over several lines) does not count (L1004): it reads nothing; a comment at the end of a line of code leaves the line counted. `--strict` refuses the migration instead, changing nothing, as long as one remains. `--dry-run` names them too.

## File bounds (`bounds`)

A document that grows past a bound used to be found by a test at the gate, after a whole session. `bounds` in `cadence.yaml` gives the same bound to the writer, at three levels, for any project:

```yaml
bounds:
  - paths: [README.md]            # patterns of `docs.sync`
    lines: 64                     # at most 64 lines
    columns: 160                  # no line of text over 160 columns (lines starting with `<` are skipped)
    tests: [test/readme.test.ts]  # tests that read these files
  - paths: [docs/concepts.md]
    chars: 15360                  # at most 15360 characters (an accent counts for one)
```

1. **The repository says it.** A `CLAUDE.md` at the root of the project lists the bounds in words, for the sessions that read it (cadence's own does).
2. **A hook measures after each write.** `cadence claude-hook bornes` (PostToolUse on Write, Edit and MultiEdit, in `hooks/hooks.json`) measures the written file against the `cadence.yaml` nearest above it and answers `borne dépassée : README.md : 70 lignes, limite 64` at once; it says nothing within the bound, and never refuses the write. A session that disables its plugins (the waves did, until 3.0.0) receives the same hook line in its `--settings` argument.
3. **The targeted gate plays the declared tests.** When a lot touches a file matched by `paths`, the gate after a writing session adds the `tests` of that entry to the files given to `testRelated`, before the full suite of the integration. A test that nothing imports (it reads the file) is not found by `vitest related`; declaring it is the only way it runs in seconds. A declared test missing from the repository is left out. An entry `paths: ['**']` with `tests` only matches every file: its tests are played at **every** fast gate (L1293), for the tests that read the whole repository (structure, imports, budgets, workflows, published package) and that no touched file can point to.
4. **A page a lot empties is read by tests nobody declared (L658).** The tests of another lot read a page of the docs (`read('docs/<page>.md')`): moving a section out of it broke one at the integration (L651, refused by R14 of lead-hold). The targeted gate adds, for each `.md` file the lot touches, the tests whose text cites the page name. The search is by name in `test/**/*.test.*`, so a test that builds the path from pieces escapes it; declare it in `bounds`.

`bounds` is a list; an unknown key, a limit that is not a positive integer or a test path with `..` is refused, like any key of `cadence.yaml` (the gate validates `cadence.yaml` after a lot that changed it).

## The lead settings (`lead:`)

The `lead:` block is read from the `cadence.yaml` of the folder where the lead runs (the parent folder of the projects), never from a
project's own file. `cadence lead tour` prints the settings it reads, so the lead never opens the file:

```yaml
lead:
  chain: on                 # on | off — default on (L772)
  ux: human                 # human | lead — default human (L197)
  contextThreshold: 120000  # tokens of context from which the lead starts nothing new (L437; 150000 before L938)
  arret: 19:30/20:00        # the evening deadlines, local time — absent by default (L904)
  reprise: "06:00"          # launches resume in the morning — default 06:00 (L922)
  rythme: on                # on | off — the quota pace line of lead tour, default on (L922)
  salon: off                # on | off — the salon, default off (L1167)
```

| Key | Default | Effect | Tour line |
|---|---|---|---|
| `chain` | `on` | `on`: the three proposals of the tour are launched without waiting for an answer; no empty slot (as soon as a run, a review or a delivery hands back, the next drawable lot is launched); a question of a run that is reversible and sourced (code, doc, norm, decision already taken) is settled by the lead with `cadence run --reponse`, noted in the plan and relayed in one line; only the irreversible, a spending, a visual taste without a rule or a contradiction with the register of requests goes up to the human. `off`: the tour stops and waits for the priority, every question goes to the human. `true` and `false` are read as `on` and `off`. It also changes the end of an integrated `cadence run` whose repository sits in this folder (L927): not `off`, the run writes as the last line of its own output `créneau libre à HH:MM (lead.chain: on, L927) : prochain tirable <projet>:<lot> « <titre> » — à lancer par le lead : cadence run --fond --lot <lot> "<brief>"` (or `rien à tirer (<raison>)`), read from [`cadence suivant`](lead.md#suivant), and launches nothing; `off`, that line is not written ([cadence run](v2/2026-11-09-cadence-run.md)) | `enchaînement : on (…)` or `enchaînement : off (…)`, always |
| `ux` | `human` | who records `raf ux` for a visible lot ([lead](lead.md)) | `verdict UX : lead …` when `lead`, last line |
| `contextThreshold` | `120000` | an integer ≥ 1 read by `cadence session context` ([lead](lead.md)); `150000` until L938, lowered for shorter lead sessions | none |
| `arret` | none | one or more local times `hh:mm` separated by `/`: the deadlines of the evening; `00:00` (or `24:00`) is the end of the day, not its start. The slots line of `lead tour` and `lead release` then gives the time and what is left before each deadline, with `⚠ trop tard pour un run de ~N min` when less than the median run (the `run` wall time of `cadence perf`, 30 min without one) is left ([lead](lead.md#the-evening-deadlines-leadarret)) | `… · créneaux libres : 1 sur 3 · il est 19:05 · 19:30 dans 25 min ⚠ trop tard pour un run de ~30 min · 20:00 dans 55 min` |
| `salon` | `off` | `on`: the lead session is the salon — it discusses, decides and settles questions, makes no gesture, and reads `cadence lead tour --court` (30 lines at most: ⚠ perf, questions waiting for an answer, the engine's lines to the lead not yet said read with `--lu`, slots); `--court` is refused while `off` ([lead](lead.md#the-salon-leadsalon)) | `salon : on (…)` when `on` |

`reprise` and `rythme` (L922) feed the guard `arret` and the quota pace line of `lead tour`: [gardes](gardes.md). The keys `gardes:`
and `securite:` of a project or a lead folder, and `session.memoire.tasser`, are described there too; `cadence init` writes them.

Any other value is refused with the key at fault (`cadence.yaml · ✗ erreur : lead.chain doit être « on » ou « off », pas "parfois"`
in the tour; `cadence config set` refuses to write it). The skill `/lead` reads these lines and behaves accordingly ([lead](lead.md)).

## References: `cadence ref` and `cadence run`

One key of `cadence.yaml`, `references`, serves both commands that read reference documents, in one form (L760):

```yaml
references:
  dir: ~/kb/references            # cadence ref: where its documents go (outside any Git repository)
  run:                            # cadence run: a word of the lot (title, notes) turns on the complete mode
    - mots: [sigwx, jet, cb]      #   words, compared without accents or case, as whole words
      docs: [docs/normes/sigwx.md] #   documents read in full (relative to the repository, absolute or under ~)
```

**Where the words are searched** (L1276): with `--lot` and a lot the plan holds, in its title and notes only — an instruction the lead pastes in
every request no longer attaches its documents to every lot. A word found only in the request is named in the launch line, with the `--piece` that
attaches its document. A sub-task (`--lot L12/t1`) is read alone, with its own notes kept under its lot (`raf note L12/t1` writes them there,
starting with `[L12/t1]`). The plan is read in your working tree, committed or not: a lot just added by `raf add`, a note just written by
`raf note` count. With `--fond`, a word left out is also said in the terminal. Without `--lot`, or when the plan does not hold the lot (the launch line says so), in the request.

`dir` is relative to the folder of `cadence.yaml`, absolute, or under `~` (`~` alone or `~/…`, replaced by `$HOME`; `~user` is not expanded).
Both parts are optional. Without `dir`, `cadence ref` stores under `$XDG_DATA_HOME/cadence/references` ([ref](ref.md)); without `run`,
`cadence run` takes the light mode unless a `--piece` or `--complet` is given ([cadence run](v2/2026-11-09-cadence-run.md)).
The two commands and the gate that validates `cadence.yaml` read the key with the same code (`scripts/references.mjs`): a file one accepts, the
others accept too. A malformed key is refused by all three with the key at fault (`references.run[0].docs : liste non vide de textes attendue`),
never read as « no reference »: an unknown key under `references` or in an entry, a `mots` or `docs` that is not a non-empty list of texts, an empty `dir`.

**The former form of `cadence run`** — a list directly under `references:` (`references:` then `- mots: …`) — is still read, as `references.run`,
and each command says so: `cadence run` in its launch lines, `cadence ref` on its error output, once per command
(« references en liste (ancienne forme de cadence run) : lue comme references.run ; écrire … »). Move the list under `run:` to silence it; such a
file has no `dir`, so `cadence ref` uses its default folder.

## Generated files: `run.regenerate`

A `cadence run` session may not run `cadence` or `raf`. A project whose generated files come from such a command (the News data of
`cadence news build`, a published plan) declares it, and the run plays it itself, in its worktree, after the rebase and before each gate (L781):

```yaml
run:
  regenerate:                                 # played in order; nothing declared, nothing played
    - { command: npm run news, dir: frontend } # dir: folder of the repository (default: its root)
    - { command: npm run plan }
```

What the commands change is committed as one commit of the lot, hooks included, with a neutral message
(`chore(<lot>): régénère les fichiers générés déclarés (cadence run <id>)`, trailer `Cadence-Run-Regeneration: <id>`), so the gate judges the
commit that is integrated. A file such a command rewrites outside a run (a hook, a build) and that the pre-push must not count as
an unreviewed commit of the lot is declared in `plan.generated` instead ([raf](raf.md#generated-files-outside-the-plans-writes-plangenerated-l974)). Nothing is guessed from a script name: a project without the key runs as before, even with a `news` script.
A failing command, a missing `dir`, a commit refused by a hook, or an uncommitted file the commands rewrite is handed back to the session like a
red gate, with the files put back as they were; this has its own correction, it does not use the one of the gate.
Before every rebase and every resumed session, all the run's regeneration commits are removed and played again on the updated tree.
Output written to files that git ignores is seen by the gate but never committed. `dir` is relative to the repository, without `..`,
`/` or `~`; any other key, or a malformed entry, is refused by `cadence run` and by the gate that validates `cadence.yaml`, with the key at fault.

## Fast gate during a run: `run.fastGate`

By default the gate of `cadence run` plays the whole suite before it integrates. A project whose suite is long declares a **fast gate** (L838):
during the run, the test step plays only the tests touched by the diff of the lot, and the full suite is played once, at the delivery gate
(`cadence verify --gate`, which the pre-push hook requires for the pushed sha). Build and `analyse` are played as before.

```yaml
run:
  fastGate: true                               # derived from porte.test « [npx ]vitest run[ options] » : vitest related --run [options] {files}
  # or
  fastGate:
    command: npx jest --findRelatedTests {files} # any launcher that takes the touched files; {files} is required
    dir: backend                                 # files are passed relative to it and the command runs in it (default: the root)
    full: [package-lock.json, jest.config.js]    # touching one of them plays the full suite (cadence.yaml always does)
    citeMax: 10                                  # a touched page cited by more tests than this no longer adds them (default 10)
```

The files given to the command are the files the lot adds or changes since its start on the target branch, plus the tests that `bounds`
declares for them and the tests that cite the name of a touched file that is not code (a page, a data file: the test reads it, it does not
import it). A touched file that every lot touches would bring half the suite that way (L1244, issue #94: 102 files for a lot of 11): a
touched file that `docs.sync` names among its `docs`, or whose name more than `citeMax` tests cite (10 by default; `0`: never by citation),
no longer adds the tests that cite it — the tests `bounds` declares for it are still played, and the delivery gate plays the rest. Leaving
tests out never turns a fast gate into a full one: when the lot touches no code and nothing else selects a test (a lot of pages only), the
tests left out are taken back (« +n par citation (écartés pour « … », repris : …) »); when the command then finds no test (a page plus code
that no test imports), it is played again with the tests left out, and the full suite only if that finds none either.
**A deleted or moved test file that nothing imports or cites** (a leaf test, L1265) adds nothing: when the lot does nothing else, the
gate plays no test and says « porte rapide (run.fastGate) : aucun test à jouer — 1 test(s) supprimé(s) ou déplacé(s) (…) que rien n'importe ni
ne cite ; … ». A test file is `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py`, `*Test(s).java|kt|cs`; « imports or cites » means that its name
without the extension appears as a whole word in a tracked file (a script, a config, a docs page, a test or a code comment counts), or that a
tracked symbolic link leads to it. The tracking records do not count, no test depends on them: the `.cadence/` folder, the plan file that
`plan:` declares elsewhere, `changelog.d/` and `CHANGELOG.md` (at the root of the repository). A
file loaded by a glob or a computed path is not seen by this reading: declare the tests that list such a folder in `bounds`; the delivery gate,
which plays the whole suite, is the net. The tests that `bounds` declares for a deleted test are played; one of them outside `dir` or missing
from the disk plays the full suite instead.
**The full suite is played instead, and the run says why**, whenever the selection is uncertain: any other file deleted or moved (the tests
that read it cannot all be found), a deleted test that is still imported or cited, or whose folder is gone with it, a file of `full` touched, a file outside `dir`, no file at all, or a command that finds no test
(`No test files found`, `No tests found`, `no tests ran`). A green fast gate records **no verdict** for the sha: the delivery gate plays the
whole suite. A red test of a fast gate is first replayed alone, like one of the full gate (L842), through the replay of the suite it stands
for (`testReplay`, deduced launcher, or the replay of the part whose folder is `dir`). The state of the run keeps each gate it played (`portes`: targeted or not, green or red, seconds) and the integrated detail says
« porte rapide (run.fastGate) : tests touchés par N fichier(s) du lot ; la suite complète se joue à la porte de livraison ». When a touched
file added tests, or was kept from adding them, the line says so file by file (« non joués » counts only the citing tests the command does not receive: « 71 des 73 » when 2 of them are played anyway), and the numbers add up to N: « … par 14 fichier(s) du lot
(11 du diff ; README.md : +1 par bounds, 70 test(s) qui le citent non joués [docs.sync] ; docs/data.yaml : +2 par citation ; package.json :
122 test(s) qui le citent non joués [plus de 10 : run.fastGate.citeMax]) ; … » (the first 12 files by name, the others counted together). A malformed key
(no `{files}`, a command that cannot be derived, a `dir` outside the repository, a `citeMax` that is not a whole number ≥ 0) is refused by `cadence run` (state `sans-porte`) and by the
gate that validates `cadence.yaml`. Measure on cadence itself: [porte-rapide-l838](mesures/porte-rapide-l838.md).

The same mechanism serves a run **without** the key (L1149): once its gate is green, if the target branch moves on files the lot does not touch,
the run rebases and replays only a targeted gate — build and `analyse`, then the tests touched by the files of the lot and by the files that
arrived on the target — instead of the full gate. The linked command is the one of `run.fastGate` when declared, else the one derived from
`porte.test` (`[npx ]vitest run[ options]`); when none can be derived, or the selection is uncertain, the full gate is replayed and the run
says why. A file both sides append to and that is merged by union (`.cadence/carte.md`, `run.union`) does not count as a file of the lot,
unless the same base line was changed on both sides. A linked command that carries `--root` (or `-r`) is given absolute paths: vitest
resolves the files of `related` from its root, not from the current folder (a root set in the vitest config file is not read: declare
`dir`). A targeted gate whose command finds no test replays the full suite and is recorded `ciblee: false` in `portes`. With
`run.loop.deliver`, when the pre-push hook refuses the delivery push because the integrated sha has no verdict, the run plays
`cadence verify --gate --sha <sha>` itself, then pushes again once. See [cadence run](v2/2026-11-09-cadence-run.md#déroulé).

**What the session is asked (L1293).** With the key, the request sent to a session of the run (the work, or a correction in a new session) names
the linked command and asks for the tests of the touched files, not the whole suite: the gate takes care of it. Without the key, the request is
unchanged.

**What the fast gate cannot see.** A test that starts the program in a subprocess has no import link with the code: name it in `bounds`, or the
delivery gate finds it. A test that reads a whole folder, or runs a tool over the repository, is named under a `bounds` entry with
`paths: ['**']`: it is then played whatever file is touched. With vitest, `package.json` among the touched files does not replay the whole
suite in a run: `package.json` is in the default `forceRerunTriggers` of the vitest config, but that pattern does not cross a dot-folder, and
the worktree of a run is under `.cadence-run/`.

**A slow project without the key is flagged (L1293).** `cadence lead tour` prints `alpha · porte lente sans porte rapide : 21,8 min de médiane sur
7 portes complètes, run.fastGate n'est pas déclaré · …` when the median of the full gates kept in the run states is over 5 min, from 5 gates on
([lead](lead.md#lead-tour)).

The gate of a run is played by the **installed** cadence: declare the key only once every machine runs a version that knows it.
An older cadence refuses `cadence.yaml` (« run.fastGate inconnu », or « run.fastGate.citeMax inconnu » before L1244) and every run of the project ends red at its gate.

## Files every lot appends to: `run.union`

When the target branch has moved, `cadence run` rebases the lot on it. Two lots that each add a line at the end of the same file used to
collide there, and the session was resumed only to resolve that conflict (32 runs out of 273 of the pro account on 30-11, 28 on
`.cadence/carte.md`, 12 on `RELEASE_NOTES.md`). The rebase of the run now merges these files by union (`merge=union`): the lines of both sides
are kept, those of the target branch first (L970). `.cadence/carte.md`, whose format cadence owns (entries appended, no version section), is
merged so in every project; a project adds its own files, as `.gitattributes` patterns:

```yaml
run:
  union: [RELEASE_NOTES.md, docs/journal.md, notes/*.md]   # added to .cadence/carte.md
```

`RELEASE_NOTES.md` is not merged by union unless the project declares it: cadence neither reads nor writes it, and its format is each
project's. When it has version sections, union places a lot's entry under a version released meanwhile, without a conflict: the base has
`## Unreleased`, the target renames it `## 1.2.0` and the lot appends `- b` at the end, and the result is `## 1.2.0 … - b`. Declare it only
when your notes have no section a release renames. Same limit for any declared file: union suits a file whose lots only append.

Nothing is written in the repository: the attribute is given to the git of the run only (`git -c core.attributesFile=<file>`, a file kept in
the git folder of the worktree and removed with it), so a merge by hand or by another tool is unchanged. The user's own attributes file (`core.attributesFile`, else `$XDG_CONFIG_HOME/git/attributes`) is
copied first, and the project's `.gitattributes` keeps the last word (`RELEASE_NOTES.md merge=binary` there keeps the conflict). When another
file conflicts, the session is asked to continue the rebase with the same option, so the commits that follow keep the union. When the
target and the lot both edit the same line of a merged file, union keeps both versions without a conflict; the journal of the run then
says so, as for a conflict resolved by the session (« fusion par union au rebase sur main (<sha>) : une même ligne modifiée des deux côtés,
les deux versions gardées sans conflit, fichiers : … — à relire (L970) »), and the line is repeated in the detail of the integrated run.
`CHANGELOG.md` is refused: a union merge doubled its section titles on 2026-11-03 (L568); in cadence each lot writes a `changelog.d/<lot>.md`
fragment instead. A pattern with a space, a quote, `..`, or starting with `!` or `#`, is refused by `cadence run` and by the gate that
validates `cadence.yaml`.

## Untracked folders a run sees: `run.links`

A run's worktree is a fresh checkout: an ignored folder of the main tree is not in it. `node_modules` and `.venv` are hard-linked there,
nothing else. On 08 and 09-12 maritime's runs did not see the reference cache `docs/refdocs` (961 MB, ignored, kept in sync across machines
by the parent folder's `scripts/refdocs-sync.sh`): the `qa-drift` gate was red for a document "missing", and what the run fetched landed in
its captures (L1116, D-78). A project names such folders:

```yaml
run:
  links: [docs/refdocs]   # exact paths relative to the repository, no « .. », no pattern
```

- Each one is a **symbolic link** in the worktree to its path in the main tree (`<repo>/docs/refdocs`, not its real path: a cache that the
  main tree points elsewhere during the run is followed). Not a copy: what the session or the gate writes there goes to the main tree's
  cache and stays after the run. The launch says it: « cadence run <id> : dossiers de l'arbre principal liés (run.links) : docs/refdocs — … ».
  `git worktree remove` removes the link, never the cache.
- **Never linked**, each with its ⚠ line, the run going on: a path absent from the main tree or a dead link there (nothing is created in
  the main tree); a path already in the worktree at the commit (a tracked file under it: the run sees the commit's, nothing is overwritten);
  a folder that contains the worktree (a loop); a destination whose folder leaves the worktree (a link tracked at the commit); a link
  that git does not ignore in the worktree, so that a commit of the run would carry it. **Write `docs/refdocs` without a final slash in
  `.gitignore`**: a pattern `docs/refdocs/` matches a folder only, and a link is not one (the line says it).
- Linked before the dependencies: a `node_modules` or a `porte.worktreeFiles` entry under a linked folder is neither linked nor copied into
  the main tree's cache (`porte.worktreeFiles` says « … sort du worktree »).
- A malformed value is refused by `cadence run` before its worktree and by the validation of `cadence.yaml`. Only the run's worktree gets
  the links: the throwaway copy of `cadence verify --gate` still neither copies nor links data folders (L455). Code: `scripts/copie-run.mjs`;
  tests: `test/run-links-l1116.test.ts`, `v2/test/run-links-l1116.test.ts`.

## Cost cap before Fable: `run.escalationCostCap`

`cadence run` moves a lot to Fable on its own at the 3rd correction pass or after two non-compliant reviews, code or UX (L726, L874), or on a read-only plan at the 3rd pass of the lot (L1005). On the pro account
on 30-11, 21 escalated runs made 26 % of the spending for 8 % of the runs, and one lot cost 286 $ in 7 runs. Above a cap on the cost of
the lot, summed over **all its runs** (the `cout_usd` of every run state of the lot in `.cadence-run/`, the current run included),
the run no longer escalates (L971):

```yaml
run:
  escalationCostCap: 40     # dollars, the default; false: no cap
```

- **At launch**, with the default model: no session, no worktree, no branch. The run ends in state `plafond-cout`, and its line says
  the cumulated cost, the cap and the refused escalation (« plafond de coût du lot L12 atteint (L971) : 52.10 $ cumulés sur 6 runs ≥
  40.00 $ (run.escalationCostCap) : escalade vers Fable refusée (2 revues non conformes du lot L12 (…)) ; aucune session lancée »).
  The lead decides: `--modele opus` (no escalation) or `--modele fable` (an explicit choice is never refused), or a higher cap.
  With an explicit `--modele opus`, the run plays on Opus and its launch line says the escalation was not made.
  With `--fond`, the launcher makes this check before it detaches: the refusal is written to the terminal with exit code 1, nothing
  is detached and no « lancé en arrière-plan » line is printed (L1234).
- **During a run**, at the 3rd red-gate correction: the session is not resumed on Fable; the run ends in `plafond-cout`, worktree kept,
  with the red gate in its detail. `cadence run --reponse <id> "<instruction>"` resumes the correction on the current model.
- Under the cap, the escalation happens as before. A lot with no past run costs 0 $ and is never blocked. The default, 40 $, is about
  ten times the median cost of a lot (1.5 to 5 $ per project, study of 25-11 in `docs/etudes/2026-11-25-temps-lot-prod-et-tests.md`). A value that is not
  a positive number or `false` is refused by `cadence run` before its worktree and by the gate that validates `cadence.yaml`.

`cadence perf` gives the share of the spending in escalation and the lots handed back for the cap ([docs/perf.md](perf.md)).

## Compaction time as lost time: `run.compactLossPercent`

```yaml
run:
  compactLossPercent: 10     # % of the run's wall time, the default; false: never lost time
```

`cadence run` counts the compactions of its sessions and their minutes. Strictly above this share of the run, the minutes are lost time:
the end line of the run gives them (« · compactage : 22 fois, 54 min (22 % du run) »), and `cadence inspect` and `cadence perf` add them to the lost time
([docs/perf.md](perf.md#compaction-time-of-a-run-l1304); `inspect` counts once those that fit in the [correction of a red gate](perf.md#red-gate-time-l1386)). Under it, or with `false`, `inspect` and `perf` still give the count and the minutes. The
threshold is read at the end of the run and kept with the measure: changing it does not rewrite past runs. A value that is not a number
above 0 and at most 100, or `false`, is refused by `cadence run` before its worktree and by the validation of `cadence.yaml`.

## Memory cap of runs and gates: `run.memoryMax`

On the pro account on 03-12, one mutant of a mutation test took 12 GB and brought the PC down (WSL out of memory at 24 GB). Every session of
`cadence run` and every gate command (the run's gate and `cadence verify --gate`) now plays in its own systemd user scope, capped and without
swap (L1056): `systemd-run --user --scope -p MemoryMax=<cap> -p MemorySwapMax=0`. Past the cap the kernel kills inside that scope, never
elsewhere on the machine.

```yaml
run:
  memoryMax: 8G     # a systemd size (512M, 12G, bytes, also as a YAML number: 8589934592) or a share of the machine's memory (50%); false: no cap
```

- **Without the key**, the cap is 8G on a machine of 16 GB or more, else half its memory (`50%`): min(8G, 50 %).
- **A gate command** over the cap is stopped whole (`OOMPolicy=stop`; the scope ends in `Result=oom-kill`, read once systemd has closed
  the scope). The gate is red, never replayed nor excused, and says it: « porte du run : plafond mémoire atteint (run.memoryMax = 8G,
  L1056) : « npx stryker run » tuée par le noyau dans son scope systemd, la machine reste debout — … » (`verify --gate : plafond mémoire
  atteint …` for `cadence verify --gate`). Red even when the command exits 0: a launcher that outlives its killed worker can. The replay
  alone of a red test (L842, `porte.testReplay`) plays in the same capped scope; a replay over the cap keeps the gate red,
  even when a later replay of the same test passes (the test is not counted unstable).
- **A session** keeps going (`OOMPolicy=continue`): the kernel kills the biggest process of the scope, the test that runs away, and the
  session sees `Killed` in its command's output. If the session itself ends killed (SIGKILL), the run says « plafond mémoire atteint
  probablement »; `cadence run --reponse` resumes it.
- **Without a systemd user manager** (macOS, a container, WSL without systemd, no user bus), nothing is capped and it is said once:
  « cadence run <id> : plafond mémoire 8G NON appliqué — macOS n'a ni systemd ni cgroups ; … » (same line for `verify --gate`, and for
  `cadence run --reponse` when the resumed session goes without the cap). cadence tries, once per process, a scope with the exact options
  of the launch (`MemoryMax`, `MemorySwapMax=0`, `OOMPolicy`): a systemd older than 253 (Ubuntu 22.04 has 249) refuses `OOMPolicy` on a
  scope, so the command plays uncapped and the line says so, never a red gate from a `systemd-run` that ran nothing.
- `CADENCE_MEMORY_MAX` (a size, or `false`) replaces the key for one launch. A gate on another host (`porte.gate.host`) is not capped
  by this machine, nor is the local CI of `cadence deliver` (`deliver.ci.command`), its deploy and its checks: they play after a gate
  that ran under the cap. A value that is not a size, a percentage or `false` is refused by `cadence run` before its worktree, by
  `cadence verify --gate` before the gate, and by the gate that validates `cadence.yaml`.

8G is the pro account's own fix, a third of a 24 GB machine, above cadence's own gate (vitest, 8 workers). A project whose gate needs more
raises it. Code: `scripts/plafond-memoire.mjs`; tests: `test/plafond-memoire-l1056.test.ts`, `test/plafond-memoire-r2-l1056.test.ts`,
`v2/test/run-plafond-memoire-l1056.test.ts`, `v2/test/run-plafond-memoire-r2-l1056.test.ts`.

## A committed contract without the request: `run.privateContract`

`cadence run --lot` commits the contract of the lot, `.cadence/contrats/<lot>.json`, with the whole request and its quotes. In a repository
shared with others, this key keeps them out of that file (L1322):

```yaml
run:
  privateContract: true     # false, the default: the committed contract carries the request
```

- The committed file keeps the number and the answer of each point, and a fingerprint. The full contract stays in a local copy,
  `<git-common-dir>/cadence/contrats/`, never committed; the session still receives all of it, and the point-by-point check is the same.
- A point keeps its text and quote only when the quote is in a text the repository already carries when the run starts (the committed
  plan, a tracked piece) and does not repeat the request: a sheet, review or common instruction attached from outside the repository, an
  untracked piece or an uncommitted note is not written into the contract.
- A run that commits the request back into the contract, even in an earlier commit, ends `contrat-incomplet`. Copied into another file or a
  commit message, it is only named by a `⚠` line before the integration; a paraphrase is not seen.
- `--demande-humaine` still writes the request in the committed register (`.cadence/demandes/`).
- A value that is not `true` or `false`, an empty key included, is refused by `cadence run` before its worktree and by the validation of
  `cadence.yaml`, as is an unknown key under `run:`.

Relaunch, missing local copy, key set on an already committed contract: [cadence run](v2/2026-11-09-cadence-run.md). Code:
`scripts/contrat-prive.mjs`; tests: `v2/test/run-contrat-l1254.test.ts`.

## The loop after a green gate: `run.loop`

Until now the lead launched, after each `cadence run`, the code review, the UX review of a visible lot, the fix, the delivery and the QA by
hand (D-47, 29-11). With `run.loop`, the run chains them on its own (L947):

```yaml
run:
  loop: true                  # 2 passes and the delivery; false or absent: no loop (the default)
  # loop: { passes: 1, deliver: false }
```

- **After the green gate**, the run resumes **the same session** (`--resume`, never a new one: cause C2, the context is not cut) and asks it to
  run the agent `cadence:code-reviewer` on `git diff <start>..HEAD`, and `cadence:ux-reviewer` when the lot is visible, as subagents; to fix
  each real finding there and commit; then to write its verdicts in `<worktree>.revue.json`. These agents are kept in the session base
  (`run.session`) when `run.loop` is declared.
- **No extra gate (C3)**: the gate is played again only when the pass committed fixes, as after a red-gate fix. A conforming pass costs no gate,
  even when the pass was paused by a question or a quota and resumed. If git cannot put back the head the gate judged (an uncommitted file in
  the way), the gate is played again and the run's log says why (`tete_refusee` in the pass).
- **At most `passes` passes (2)**: non-conforming with fixes and a pass left, the review reads the fixes again; otherwise the loop stops and the
  lot goes back to the lead with a non-conforming verdict. A question to Sylvain stops the run (`attente`), as during the work.
- **After the integration**, `raf review <lot>` (and `raf ux <lot>` for a visible lot) are posted with the verdict of the last pass, its origin
  and its pass number; the run's end line says the loop: passes, verdicts, time and cost of the loop (`boucle` in the run state).
- **Delivery and QA**: when the lot is conforming (code, and UX if visible), `deliver:` is declared and `run.loop.deliver` is not `false`,
  the run pushes its target branch to `origin`, plays `cadence deliver`, then, if `deliver.verify` gives a URL, resumes the same session for
  `cadence:qa-reviewer` on it (`<worktree>.qa.json`); the worktree is removed after. The run stays `integre` whatever the delivery says;
  the delivery and the QA come after the run's end line, so a last line `cadence run <id> : integre · livraison : … · QA : …` says them.

The loop is to be measured on 5 lots before it becomes the default: lead gestures between the launch and the delivery (target 0), share of
verdicts conforming at the first pass and QA defects (unchanged or better), cost per lot (≤ the manual loop). Any other key or value is
refused by `cadence run` before the worktree and by the gate that validates `cadence.yaml`.

## Session base of a run: `run.session`

Each session of `cadence run` loads only what a run uses (L936, L1312). By default:

- **tools**: `Read`, `Grep`, `Glob`, `Edit`, `Write`, `Bash` and `Agent` (`--tools`); `WebSearch`, `WebFetch`, `NotebookEdit`, `ToolSearch` and the
  `Task…` tools only when `keepTools` names them;
- **MCP servers**: none (`--strict-mcp-config`), whatever declares them: the user, the project's `.mcp.json`, a plugin;
- **skills**: none (`--disable-slash-commands`), even when the request, the brief or a `CLAUDE.md` names one;
- **agents**: the built-in ones and the project's own, with the tools of the session only: an agent whose `tools:` names `WebFetch`, `WebSearch` or
  an MCP tool gets it when `keepTools` or `keepMcpServers` keeps it; those of the user (`<config>/agents`) and of the kept plugins are denied
  (`permissions.deny` `Agent(<name>)`);
- **`CLAUDE.md`**: the user's and the repository's; those of the folders above the repository are excluded (`claudeMdExcludes`: they speak to the
  session that leads, not to the run).

The hooks of the user and of the project, the write guards of the run, `.cadence/connaissances.md` and the pieces are not touched by any of this.
Measures: [base of a run](mesures/socle-run-2026-11-28.md). A project keeps what it needs:

```yaml
run:
  session:
    parentClaudeMd: true          # default false: keep the CLAUDE.md of the folders above the repository
    userClaudeMd: false           # default true: also exclude the user's CLAUDE.md
    keepAgents: [gis-expert]      # agents of the user or of a kept plugin (cadence:code-reviewer) the run may call
    keepSkills: [norme-etude]     # skills kept, by folder name (cadence:lead for one of a kept plugin); the Skill tool comes with them
    keepMcpServers: [playwright]  # MCP servers kept, by name; ToolSearch comes with them
    keepTools: [WebSearch]        # built-in tools added to the seven above
    bashOutputMax: 15000          # default 15000 (L938): characters kept of a Bash output, cut in the middle beyond; false: Claude Code's 30000
    compactWindow: 160000         # default 160000 (L938): the window, in tokens, on which auto-compaction is decided; false: the model's (1M)
    freshFix: true                # default true (L938): the red-gate fix of a light run in a new session with a summary; false: the same session
```

**A bounded context (L938, D-45).** On 27-11 a call of a run carried 175k tokens on average (266k at most), and 41 % of its cost was
the re-reading of that context. `bashOutputMax` and `compactWindow` go to the `env` key of the run's settings (`BASH_MAX_OUTPUT_LENGTH`,
`CLAUDE_CODE_AUTO_COMPACT_WINDOW`): on a 1M window Claude Code never compacted a run. `freshFix` opens the fix after a red gate of a
light run in a new session whose request is the fix, with the work's commits, files and report; a full run keeps resuming its session
(a new one would have to read every piece again). The measure: `node scripts/contexte-runs.mjs` ([cadence run](v2/2026-11-09-cadence-run.md)).

**Names (L1312).** An unknown name is refused before the worktree is created, with the key at fault and the names found: `keepTools` also by the
gate that validates `cadence.yaml`; `keepSkills` and `keepMcpServers`, which depend on the machine, by `cadence run` only, and again before each later
session: a name removed from the machine since the launch stops the run (a skill of the repository the run removes itself does not). A skill is named
by its folder (`.claude/skills/<name>`, `.claude/commands/<name>.md` of the repository or of the user), not by the `name:` of its header. As soon as one skill is
kept, the others are cut one by one (`skillOverrides`), and Claude Code does not let the skills of the plugin cadence be cut that way: they come back.
An MCP server is looked for in `.claude.json` (the repository, then the user), in the `.mcp.json` of the repository (committed: the run works in a
worktree), and in the plugins cadence and playwright when enabled. Its definition goes to a file readable by the user only, next to the
settings of the session, never into the arguments.

**A visible lot** drives a browser by Bash: a Playwright script of the project (`cadence sondes` stays with the lead: the run refuses it). For the `browser_*` tools, declare the server
(`claude mcp add playwright …`, or the playwright plugin) and name it, `keepMcpServers: [playwright]`: its tools are `mcp__playwright__*`, which the
agent `cadence:ux-reviewer` of `run.loop` also accepts. Without it, that agent works by Bash.

**One choice for the whole run.** The options are read at the launch and kept in the state of the run: a fix after a red gate, `--reponse` and every
other resume start with the same ones, even if the session edits `cadence.yaml`; the project's `.mcp.json` is read at the commit the run starts from. The
definitions of the user and of the plugins are read again at each resume (they may hold a secret, never copied to the state): a kept server
removed from them stops the resume with its name; put it back, then resume.

Any other key or a malformed value is refused by `cadence run` before the worktree is created, and by the gate that validates `cadence.yaml`,
with the key at fault. The bench does not take these cuts.

## Review model: `review`

The model of the code review follows the size of the lot (L976, D-52: on 120 h the reviews took 16 % of the quota, all on Opus, even for a
lot of 2 $). A lot is **small** when its diff counts fewer than `smallLines` lines, it has no screen (not `visible`, no `screen:` in the
plan) and none of its counted files is under a path of `fullPaths`: its review runs on Sonnet; any other lot on Opus. The lines are those of
the **net** diff of the lot's commits not yet reviewed (those `raf done` would refuse): one `git diff -M` from the parent of the oldest to
the newest, on the files they touch, added plus removed — a fix that rewrites the lines of its feat counts them once, a pure `git mv` counts 0
(a renamed file is sensitive when either of its paths is under `fullPaths`). Tests (`*.test.*`, `*.spec.*`, `test_*.py`, `*Test.java`,
folders `test/`, `tests/`, `__tests__/`, `spec/`), `changelog.d/` and the plan's files (the plan, `.cadence/`, `plan.onWrite.files`,
`plan.generated`: the definition of the push gate) are not counted.

```yaml
review:
  smallLines: 100      # default: 100 lines and more is a full review
  fullPaths: [v2/]     # default: none; a counted file under one of them is a full review (cadence: the run engine)
```

The end of an integrated `cadence run` prints `revue conseillée : sonnet — 42 lignes, pas d'écran (2 commits non revus)` (last line of the `detail`
of the `integre` state, read from `raf commits <lot> --revue`), and [`cadence lead tour`](lead.md#lead-tour) prints the same advice for each lot in
progress whose commits wait for a review: one function, the same commits. A malformed key is
refused when `cadence.yaml` is validated (`raf check`, `cadence config set`); the run and the tour then give no advice. This key is not
the former `orchestrate.review`, which set the review of a wave until 3.0.0.

### Second external reviewer: `review.second`

An optional second reviewer (L1059): a command of your choice reads the **same brief** as the code review, in parallel with it, on the lots
where a second look finds real defects on its own — measured on 03-12 over ~45 double reviews: visible lots, and the 1st pass of a lot with
state logic; from the 3rd pass on it invents scenarios, 0 realistic defect kept. Nothing in cadence names a tool: the command, its sandbox
and its ceiling are yours. **Without the key nothing changes**: `cadence relecture` prints one line and calls nothing.

```yaml
review:
  second:
    command: my-reviewer --sandbox read-only   # required; reads the brief on stdin, writes its report on stdout
    statePaths: [src/state/]   # default: none; a lot touching them has state logic (reviewed twice at its 1st pass only)
    cap: 8                     # default 8 reviews…
    windowHours: 5             # …per sliding window of 5 h, counted over all projects of the machine
    timeoutMinutes: 30         # default 30
```

The lead launches `cadence relecture <lot> --brief <file> [--rapport <file>] [--passe n]` next to the `code-reviewer`, with the brief it
gives that agent (written to a file outside the repository). The command runs in the repository with the brief on its standard input and
`CADENCE_RELECTURE_BRIEF`, `CADENCE_RELECTURE_RAPPORT`, `CADENCE_RELECTURE_LOT` in its environment; its standard output goes to the report
(`--rapport`, by default `<brief>.second-relecteur.md`), separate from the review's; a reviewer that writes `CADENCE_RELECTURE_RAPPORT`
itself keeps its file, and an empty output with no file written gives `aucun rapport`, never a report announced but absent. It is called when:

- the lot is visible (`visible` or `screen:`) and the review pass is the 1st or the 2nd;
- or the lot touches a path of `statePaths` and the pass is the 1st.

It is **not** called — the output says why — from the 3rd pass on, on a lot whose unreviewed commits touch only docs (`docs/`, `changelog.d/`,
`*.md`, `*.txt`…) or only the plan's files, on any other lot, and once `cap` reviews were launched in the last `windowHours` hours: then
`plafond atteint (8 relectures sur 8 en 5 h) : la revue seule suffit`. The pass is `--passe` (the rank of the review), or one more than the
passes of the lot already seen by `cadence relecture` in this repository, its git worktrees included (L1139). Every pass is appended to `relectures-secondes.jsonl` of `CADENCE_HOME`
(`~/.cadence/orchestrate` by default; appends only, so two `cadence relecture` at the same moment lose no entry). A reviewer that fails
never blocks the lot: exit 0, `second relecteur indisponible (…) : la revue seule suffit`. A quick failure (non-zero exit, usage limit)
read nothing and does not count against the ceiling. The command runs in its own process group: at `timeoutMinutes` the whole group
is killed, pipes and compound commands included (`my-reviewer | tee`), the output says `délai dépassé : 30 min, arrêté avec ses fils`,
and this call **counts** against the ceiling (it ran the whole delay on your plan). No process of the reviewer outlives the call.

## Short writing: `ecriture:`

`ecriture:` sets the thresholds of `cadence ecriture` (L803): words per sentence (`phrase`, 25), per instruction (`consigne`, 20),
and whether the passive voice (`passif`) and the semicolon (`pointVirgule`) are flagged. Declared, it also makes `raf news check` warn
about the entries dated `depuis` or later; a warning blocks nothing. Details: [ecriture.md](ecriture.md).

## Language of the project files: `language:`

Some projects require every comment, test name and documentation line in English. `language:` (at the root of `cadence.yaml`,
`fr` or `en`; L791, issue #67) sets the language of the files cadence writes **into the project**. Without the key, or with `fr`,
nothing changes. With `language: en`:

- the package carries English templates: `templates/acceptation-runner.en.mjs` (the runner to copy into the project, e.g.
  `tests/acceptation-runner.mjs`, same code, no French comment), `templates/fiche.en.yaml` and `templates/fiche-back.en.yaml`
  (English rules, labels and planned test names, `R1 — empty state: …`); until 3.0.0 the `accept` and `spec` steps of a wave handed them;
- the states of a screen sheet are `empty`, `loading`, `error` (all three required by `cadence spec check`) and `loaded`, so the sections
  of the mockup are `#etat-empty`… and `masque` belongs to a rule of the `empty` state; `cadence spec qa` reads the same names.

The keys of the sheets (`ecran`, `regles`, `enonce`…) stay as they are: they are the format cadence reads. The texts the product shows on
screen (`message`, the mockup) keep the language of the product, since a test asserts them exactly. The plan, the reports to the lead and
the messages cadence prints keep their language. Any other value is refused by `cadence spec check`, `cadence run` and the gate that
validates `cadence.yaml`.

## Review widths: `ux.widths`

The `ux-reviewer` and `qa-reviewer` agents look at the app at the widths of `ux.widths` (L1190), read in the project's
`cadence.yaml`. Without the key, the widths are 390, 1440 and 1920 px: a review at 1440 and 390 px alone had judged « readable » a
diagram that filled a fifth of a 2000 px drawer on the user's screen.

```yaml
ux:
  widths: [390, 1440, 2560]
```

Each width is a whole number of px from 320 to 7680, written once; the list is not empty. The largest width carries the « useful
surface » measure: the main figure of a panel (chart, map, diagram, table) covers at least 50 % of its container, or the review
reports a major finding. The viewport height follows the width (in px): 844 below 768, 900 up to 1440, 1080 above. Another key
under `ux:`, or a wrong value, is refused naming the key by `cadence config set`; the agents, which read the file themselves, review
at the defaults and name that key and the widths they did not review in what they could not verify. The delivery grid of the `ux-reviewer` keeps its own
widths (375, 768, 1024 and 1440 px).

## Spec reviewers and refused wordings: `spec`

The reviewers of a screen spec belong to the project, not to cadence (L1327). `cadence spec pret` launches those declared here:

```yaml
spec:
  relecteurs:
    - { role: ux, agent: ux-reviewer }
    - { role: metier, agent: expert-marees, quand: [marée, coefficient, src/marees/**] }
    - { role: metier, skill: droit-maritime, quand: [navire] }
```

- `role` is `ux` or `metier` (the domain expert); exactly one of `agent` or `skill` gives the name, looked up in the project's `.claude/`, then the user's, then the package.
- `quand` (optional: always) lists words read in the sheet, whole, whatever their case, accents or plural, or path patterns (with `/` or `*`) compared to the files of the spec and the paths the sheet quotes.
- Without the key, `ux-reviewer` alone, and the output says « aucun relecteur métier déclaré ». `ux-reviewer` also stands in when no declared `ux` reviewer applies to the sheet.
- `formulations` **replaces** the list of wordings `cadence spec check` refuses: texts, or `{ mot: par exemple, ou: enonce }` for one refused only in the statement of a rule; `[]` refuses none.

A malformed value or an unknown key is refused, naming the key. See [spec](spec.md#ready-spec-cadence-spec-pret-l1327).

## Conflicts settled by the lot engine: `conflicts`

`conflicts: [{ paths: [v2/budget.json], command: node scripts/fusion-budget.mjs }]` names, per file pattern, the command that merges a file in
conflict when the lot engine carries a reviewed lot over to the current branch (cherry-pick). The command is run in the repository with the file as
argument, reads its three versions in the index (`:1:`, `:2:`, `:3:`) and writes the merged file. Without an entry for every file in conflict, or
when a command fails, the carry-over is abandoned as before. Recipe and refusals: [moteur](moteur.md#conflicts-settled-at-the-carry-over-conflicts-key).

## The inquisition: `inquisition:`

`inquisition:` (L1363) turns on `cadence inquisition juger`, `guet`, `registre` and `expier`, and the journal of the refusals of
publication, delivery and putting into service: `on` for the defaults, or a table — `registre` (the versioned register, default
`.cadence/inquisition.json`), `seuils` (minutes of one cause on one lot above which the watch calls the judge: `session` 240, `porte` 120,
`attente` 240, `defaut` 60), `juge` (`modele`, default `opus`; `effort`; `delaiMin`, default 20), `controleMin` (default 5) and
`passagesParJour` (no cap by default). It is read in the nearest `cadence.yaml` that declares it, going up; `off` turns it off. Without the
key nothing is judged, written or journaled. A wrong value is refused naming the key. Detail: [inquisition](inquisition.md).

## Page speed in a real Chrome: `vitesse:`

`vitesse:` (L1013) declares what `cadence vitesse` measures: the CDP endpoint of a Chrome with a screen (`cdp`), the app (`base`), the
pages with their budget and their scripted interaction (`pages`, otherwise the routes of the QA expectations file), the slowdown (`cpu`,
default 4; `reseau`, default `4g`), the default budget (`budget`, LCP 2 500 ms, INP 200 ms, CLS 0.1) and the `tolerance` over the previous
measure. Nothing machine-specific is in the code: without the key the command refuses, and it never falls back to a headless browser.
A wrong value is refused naming the key, by the command and by the gate that validates `cadence.yaml`. Detail: [vitesse](vitesse.md).

## Machine room figures: `salle.seuils`, `salle.complement`

`salle:` declares the machine room (`cadence salle`): its machines and sources, and since L1298 the red zones of its figures
(`salle.seuils: { integres: 10, integresDes: 14, premierCoup: 40, premierCoupDes: 5, delai: 480, attente: 60 }`, the defaults) and an
optional command that prints, as JSON, what the logs do not say (`salle.complement: { commande: "…" }`). A wrong value is an error that names
the key, shown on the page: the room then runs without its configuration. Detail: [salle](salle.md).
