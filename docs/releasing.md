[← cadence](../README.md)

# Releasing

A version exists in three places and is published in two; a release does all of it, in this order.
`cadence release patch|minor|major [--dry-run]` (L341) prepares step 1 and prints steps 2 to 6 in order; it publishes nothing.
Between the version commit and the gate it also prints a **provisional local tag** `v<version>` (L508), see step 2.
The publication moves the npm dist-tag `latest` only; the `stable` channel moves once a week with `cadence release stable <x.y.z>` (L972, [release channels](canaux.md)).

1. Bump `version` in `package.json` (then `npm install` to refresh `package-lock.json`),
   `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`, and write the version's section of
   `CHANGELOG.md` (`## [x.y.z] - date`, what changes for the user, lots cited; for cadence, the fragments of `changelog.d/`
   gathered, see [CHANGELOG fragments](#changelog-fragments)), in **one commit that holds
   only those files** (the version fields and the CHANGELOG, nothing else in the manifests, the fragments of `changelog.d/` removed — never edited
   or added, and never its `README.md` —, `docs/whats-new.md`: the version in its « In two lines » list and its
   long form, which `cadence release` writes when they are missing, L753 (the README no longer carries a « What's new » section, L326)). Such a commit is
   exempt from the code-review gate like a plan commit: it closes the lot after its review, and `raf check`
   does not ask for a new one (nor does it count it as a commit without a lot). The « What's new »
   summary (`docs/whats-new.md`) is ordered by version, a number known only at the release and shared by several lots: write it
   in that commit, not before the review. A commit that touches any other file
   — or another field of a manifest, or a dependency in `package-lock.json` — is work like any other and has
   to be reviewed.
2. Put the provisional local tag on that commit, then replay the project's gate on it (L508). Some tests read the latest tag
   (`test/changelog.test.ts` checks that a lot cited under the latest tagged version has a commit in that tag); run before the tag
   exists, they still see the previous version, which is how 1.34.0 was tagged green and failed its publication. The tag is made first, local only, and the gate
   and the evaluation below each remove it (`git tag -d`, the step stays red) when they fail; nothing is pushed
   until step 4. The gate: `cadence verify --gate --sha HEAD` (L380). The version commit empties
   `## [Unreleased]` of `CHANGELOG.md`, and a test that read only that section would pass before it and fail after — the red
   publish run of 1.14.0 (L368) and the stopped 1.15.2 (L380) — so the suite is run on the content that will be tagged, before the
   billed evaluation and before the push. Red: fix it in a commit of its own and redo the version commit. A test that looks
   for the entry of a lot in the CHANGELOG reads the section that carries it (`[Unreleased]` or the published version) through
   `changelogSectionOf` (`test/changelog-section.ts`); `test/changelog-garde.test.ts` refuses a test that selects `## [Unreleased]`
   of the repository's CHANGELOG itself. The gate runs in the lead's tree or in a copy of it, both full of files git does not track
   (the `plugins/cadence-hud/.claude-plugin/types` that Claude Code generates, `node_modules`): the 1.25.0 publish run broke on three
   `hud-*` tests that read those types, present in every local tree and absent from the CI checkout (L446). That is why `cadence release`
   itself, before writing anything, **replays the publication CI in a fresh `git clone` of the version commit** (L698, see
   [`cadence release`](#cadence-release) below): a clone of the repository (only what is committed), detached on `HEAD`, where the version
   files it is about to write are committed and tagged `v<version>` exactly as the CI checkout will see them, then the `run` steps of
   `.github/workflows/publish.yml` (tag check, CHANGELOG section, `npm ci`, and what `npm publish` runs before sending: `prepublishOnly`, then
   `prepare` through `npm pack --dry-run`). Red: the release is refused with the step, its command and the end of its output, nothing written;
   the clone is removed either way. The lead no longer plays a clone step by hand. When the CI of the branch
   already played the suite green on this code, neither that replay nor the gate of this step plays it again (L1354): each says
   « suite non rejouée : verte sur GitHub, run <id> » and plays the rest. Without that proof the suite is played, once
   ([who plays the suite](#who-plays-the-full-suite-and-when)).
   With `porte.gate.host` ([remote-gate.md](remote-gate.md)) the gate is played on another machine that receives only the commit
   (`refs/cadence-gate/<sha>`), so that host does not see the provisional tag and a test reading the latest tag passes there without checking
   anything; the command's fresh-clone replay, which does carry the tag, catches it.
3. Run the plugin evaluation, `node scripts/eval-plugin.mjs npm run eval:plugin -- --trust-plugin` (billed, see [Evaluating the plugin](#evaluating-the-plugin-before-a-release)),
   on that version commit; a case below the threshold is first replayed once, its runs with the plugin only (L740: one run in six under the
   threshold had stopped two releases on a case unrelated to the version), and only a case still below the threshold on the replay stops the
   release and removes the tag (step 2); `rejeu.md` in the results folder (also at the top of `report.html`) says « rejoué » with both scores.
   Read it in the report; if you judge the case a false negative, run `git tag v<version>` again on the version commit before step 4.
4. `git push origin main v<version>` (the tag already exists, step 2; `git tag v<version>` is not run twice) — the tag starts `.github/workflows/publish.yml`,
   which publishes to npm through Trusted Publishing (OIDC, no token stored anywhere): it checks the tag
   matches `package.json`, `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` and that `CHANGELOG.md` has a `## [x.y.z]` section for it (no section, no publication), waits for `tests.yml` on Node 22 on the tag (job `node-minimal`, L1305: type-check, ratchet, package check and the tests of the version files, L1373; the suite only when no Node 22 job of `main` is green on the same code, L1368), then runs `npm publish --provenance`, where, unless the Node 24 job of `main` is already green on the same code ([who plays the suite](#who-plays-the-full-suite-and-when)), `prepublishOnly` runs the type-check, the quality ratchet (`npm run qualite`, [qualite.md](qualite.md): exit 1 when a measure other than the length of a line or a file got worse, 2 when a tool crashed or the baseline is missing) and the
   tests and `prepare` builds `dist/`; a red suite or such a measure that got worse stops the publication (fix the code, then `npm run qualite:cliquet` locks the gain); then it creates the GitHub release with that CHANGELOG section as its text. The trusted publisher is declared
   once on npmjs.com (package settings → Trusted Publisher → GitHub Actions, `Sylad/cadence`, `publish.yml`).
5. Watch the run: `gh run watch` (or `gh run list --workflow publish.yml`).
6. Check the effect: `npm view @sylad/cadence version` answers the new version. The last step of the publish run already checked that the registry
   gives the tag's commit as `gitHead`, the proof `npm run service -- v<version>` needs (L964); put the version in service with that command.
   A run is safe to re-run, and two runs for one tag queue instead of racing (`concurrency` per ref, never cancelling the one that publishes):
   a version already on npm skips `npm publish`, and a GitHub release that is missing is created (`--verify-tag`)
   while an existing one is left alone. If the package is on npm but the release is still missing, re-run the job;
   the by-hand fallback is `gh release create v<version> --title v<version> --notes-file <the section of CHANGELOG.md> --verify-tag`.

`.github/workflows/tests.yml` runs the type-check and the test suite on the same runner image and `npm ci` as the publish job, and never publishes. Since L1368 it plays Node 22 (the minimum `engines.node` allows) and Node 24 (the Node the publish job uses), in two parallel jobs, on every push to `main` and when started by hand on a branch; Node 24 alone on a `diag/**` branch; Node 22 alone on a `v*` tag, called by `publish.yml`, which waits for it, or started by hand on a tag. It starts on every push to `main` (L446: each run is a fresh checkout, which no local tree is), with `gh workflow run tests.yml --ref <branch>` or by pushing a `diag/**` branch, to see on the runner what a red publish run saw. A push on a branch cancels that branch's run still in progress (L834, `concurrency` with `cancel-in-progress`): a burst of pushes costs one run, the run of the tip, which plays every commit of the cancelled ones; `publish.yml` has its own group and is never cancelled. The suite runs once per Node version (`npm test`, after the type-check and the ratchet), and not at all on a version commit (pushed to `main` or on its tag), or commits of the plan alone (but the first push after a version, below), whose code the job of the same Node version already found green on `main`; the last step checks the package `publish.yml` would send with `npm publish --dry-run --ignore-scripts` (the `files` list, the tarball, the metadata, on the `dist/` that `npm ci` built) without replaying `prepublishOnly`. Until L834 that step replayed the whole suite inside `npm publish` (L224), which doubled the run (about 55 min a push); before each version `cadence release` plays the publish lifecycle in a fresh clone, then the smoke test of the installed package (which also covers a parent npm's configuration, L731); the suite is replayed there, as by `publish.yml`, only when the CI is not green on that code (L1354). On a commit that is not a release, `package.json` carries an already published version and npm ends that dry-run with « You cannot publish over the previously published versions » (L515). That refusal alone, read on an npm error line as `publish.yml` reads it (`EPUBLISHCONFLICT` / « previously published »), is tolerated; any other failure keeps the step red.

On GitHub the tests changed since the last version run first, and the suite stops early (L1375). With `CI=true` (set by GitHub, and by the publish rehearsal of `cadence release`), `vitest.config.ts` puts the `test/*.test.ts` files of `git diff --name-only <tag>..HEAD` at the head of the `principal` project, each played once; `<tag>` is the last `v<x.y.z>` before `HEAD`, so a run on a tag compares with the version before it. The `lourds` project still comes last, and the tests of `v2/` keep the usual order. The run says `[tests] 70 fichier(s) changé(s) depuis v3.5.0 joué(s) d'abord (L1375)`; without a tag, or when git fails, it keeps the order of vitest and prints the reason. `bail` is 3 there, 0 elsewhere (the gate plays the suite to the end). vitest counts a red file as well as its red tests, so the run usually stops at the second red test; several tests of one file that fail within milliseconds may be reported too late to stop it, and it then stops at the next red one. Files that fail to load and red `beforeAll` hooks do not stop it by themselves. The files still running are cut at their current test and the others never start: the list of red files may be incomplete, and the run ends with `[tests] suite arrêtée tôt sur ses tests rouges (bail, L1375) : 861 fichier(s) de test sur 936 n'ont pas eu leur tour, d'autres ont pu être coupés en route`. That line also carries « Unhandled Error », which the gate reads: if `CI=true` is exported in the shell of a local gate, the suite stops there too, and no red test of a cut suite is excused by its replay. Measured on 1 January 2027 (Node 22.23.5, 20 cores, 10 workers, empty vitest cache, load 13 to 16, from 1.8 for the first run), the time until the three files of run 53119150830 (known red there after 43 min) had finished: 106.8 s and 106.3 s with the new order; with the old one they were not finished when the run was cut at 290 s, twice. The third pair did not fit in the 15 minutes allowed, and the gain on the GitHub runner, which has fewer cores, is not measured. The order is in `test/tests-changes-dabord.ts`, tested by `test/tests-changes-dabord.test.ts`.

The suite runs the same way on your machine as on that runner, **without `raf` or `cadence` installed** (L384): `test/global-setup.ts` replaces, in the `PATH` of the tests, every folder outside the repository that carries a `raf` or a `cadence` (`~/.local/bin`, the global npm folder, the plugin's `bin/`) by a mirror of that folder without those two names — the other tools stay, `node` included. A test that relies on the installed tool turns red on the lead's machine and in the gate, not only in the publish run: the 1.16.0 publication failed because the post-commit hook of `test/raf-init-commit.test.ts` (R2) found `raf` in the developer's `PATH` and not on the runner. A test that needs `raf` (a hook, a script) builds its own from the sources (`CADENCE_TEST_PACKAGE`).

A full run of the suite (`npx vitest run`, with no file filter, the command of the gate and of `npm test`) also checks that it played every test file it declares (L1003): each file that reaches the end of its tests writes its path to a log (`test/setup-env.ts`), and the end of the run (`test/global-setup.ts`) compares that log with the files the projects of `vitest.config.ts` find on disk. It prints `[tests] 685 fichier(s) de test joué(s) sur 685 déclaré(s) (L1003)`, or turns the run red and names each file that was not played to the end. Under vitest 3 (L870 to L994, 2 December 2026), one full run in three ended without playing the 16 files of the `lourds` project, with no error: 557 files played out of 573, a gate that could be green without them. A replay of some files (`vitest run <file>`, `vitest related`), `--project`, `-t`, `--shard` or `--bail` on the command line compare nothing, and a run that the `bail` of `vitest.config.ts` stopped says so instead of naming the files it did not reach; the logic is in `test/fichiers-joues.ts`, tested by `test/fichiers-joues-l1003.test.ts`.

The folders of `tempDir()` (`test/helpers.ts`) live as long as what created them (L1273): one created during a test (its body, `beforeEach`, `afterEach`) is removed when that test ends; one created when the file loads or in `beforeAll`, or with `tempDir({ partage: true })` to hand it to the next tests, is removed by the end-of-file cleanup (`test/setup-env.ts`). That cleanup refuses, naming the file and the count, when more than 20 000 entries are left to it, and leaves them to the end-of-run check: on 19 December 2026 (v3.3.0 CI) `test/mise-en-service.test.ts` passed its 48 tests, then its end-of-file cleanup removed 158 folders and 177 791 entries in one go, 3 s on a local NVMe and over 35 s on the GitHub runner (`Hook timed out in 35250ms`); it now leaves 303. A guard counted in entries holds on a slow machine as on a fast one; the logic is tested by `test/menage-par-test-l1273.test.ts`.

The Claude Code plugin is read from the repository, so pushing `main` is what updates it; npm is what
`npx @sylad/cadence` and a global install read, and only the tag publishes there. A missing tag, or a red
publish run, leaves npm behind without any other error — 0.3.0 and 0.4.0 were never published — hence
step 6.

## `cadence release`

```sh
cadence release minor --dry-run   # replays the publication CI on the simulated version commit, says what it would write; writes nothing
cadence release minor             # writes the version files and the missing forms of docs/whats-new.md, prints the steps
cadence release minor --suite     # the same, then plays the lead's steps itself, stopping at the first red one (L924)
cadence release --suite           # resumes a prepared release where git shows it
cadence release patch --force-niveau "<reason>"   # below the level the CHANGELOG calls for, the reason written in the section (L1041)
```

It computes the next `x.y.z` from `package.json` and writes it, **only the version fields**, in `package.json`,
`package-lock.json` (the root and `packages[""]`), `.claude-plugin/plugin.json` and the `.claude-plugin/marketplace.json`
plugin that carries the name of `plugin.json` (the other plugins of the marketplace keep their own version); a file that does
not exist is skipped. In `CHANGELOG.md` the `## [Unreleased]` section becomes `## [x.y.z] - <date>` and **an empty
`## [Unreleased]` is kept above it** (without it, the `CHANGELOG.md` union of the worktree mode of the waves, L314 until 3.0.0,
had nowhere to put the next lots' entries). In a repository that has a `changelog.d/` folder, cadence's own included, the section
also gathers the **fragments** of that folder and the version commit removes them, see [CHANGELOG fragments](#changelog-fragments).

### Documents to reread

A version can carry a page or a diagram that the code left behind (L1364). With `docs.release` in `cadence.yaml`, `cadence release patch|minor|major`,
`--dry-run` or not, first compares each declared document with its sources, before any gate and before writing anything:

```yaml
docs:
  release:
    - doc: docs/run-*.svg                   # a pattern or a list of patterns
      from: [src/run/**, '!**/*.test.ts']   # what the document speaks of; `!` excludes
```

A document is listed when a commit since the latest version tag changed one of its sources and no later commit changed the document: the output gives
the document, the sources and the commits. One listed document stops the command (exit code 1), nothing is played nor written. Two ways out:

- the document is wrong: fix it and commit it. A commit that changes the source and the document together counts as done;
- the document is still right: `cadence docs confirm <doc> --reason "<checked against what>"` records the sha it was reread at, the reason and a
  fingerprint of the document and its sources in `.cadence/docs-release.yaml`, then prints the command that commits this file. The release reads the
  committed file only. A source that changes again cancels the confirmation; a rebase does not.

What counts is what the version would publish: a document and sources back to their published content are not listed, a fix that a merge dropped does not
count, and a merge that rewrites the document does not stand for a rereading of the sources changed before it.

A light and a dark version of one image (`x-light.svg` and `x-dark.svg`, `clair` and `sombre` too) change together: one changed without the other is
listed, and so is the one left when the other is removed or renamed.

`cadence release --suite` without a level, which resumes a prepared version, checks again until the tag is pushed.

Everything is read in the commits: an uncommitted fix does not count, and `docs confirm` refuses while the document or one of its sources is uncommitted
(the version number a prepared release has just written excepted). A shallow clone that misses commits since the latest version is refused (exit code 2)
with the command that completes it.
A pattern that matches no tracked file is refused (exit code 2), so a renamed page does not leave the check silently. Without the key, nothing changes.
Cadence does not judge whether a page is true: it says which ones to reread. Declare the files a document really speaks of; a list as wide as the
repository would ring at every version.

### CHANGELOG fragments

Since L679 cadence's own lots never edit `## [Unreleased]` of `CHANGELOG.md`: each lot writes its entry in
`changelog.d/<lot>.md`, one or more Keep a Changelog sections (`### Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`,
`Security`), each followed by its entries. Two branches that edited `[Unreleased]` conflicted at every rebase (7 add-only
conflicts and 13 replayed gates in the 2026-11-07-0800 wave, 80 min of 970); two branches that each add a file never do.
`[Unreleased]` stays empty (`test/changelog-fragments-l679.test.ts` checks it) and a review fix edits the lot's fragment.
If a release removed that fragment after the fix's branch started, the rebase stops on a modify/delete conflict, handed back
to the run's session like any rebase conflict ([cadence run](v2/2026-11-09-cadence-run.md), L723); no message names the
fragment. The gesture is written in `changelog.d/README.md`: recreate `changelog.d/<lot>.md` with only what the fix
changes, the earlier entry being published already.

`cadence release` reads every `*.md` of `changelog.d/` but `README.md` (the folder's instructions, which keep it alive after
a release), groups the entries by section in that order, the most recent lot first within a section (`L711` before `L710`,
then by name), after the entries still under `[Unreleased]` if any, writes them as the section of the version (same form as a
section written by hand), and lists the fragments in the version commit's `git add` as removed (`--dry-run`: `retirerait :
changelog.d/L679.md`). The replayed CI sees the same commit, fragments removed. A tool that wants the next release's text
reads `changelogWithFragments` (`src/news/changelog-fragments.ts`). A repository without `changelog.d/` releases exactly as before:
the folder is what turns fragments on.

It refuses, with exit code 2 and nothing written:

- a tracked file modified, `docs/whats-new.md` excepted (an untracked file does not count: the commit names its paths);
- a missing `CHANGELOG.md` (the one file that is not skipped: the release renames its `[Unreleased]` section);
- a fragment of `changelog.d/` with an unknown section title, text before its first title, or no entry (the message names the file);
- an `[Unreleased]` section that is missing or holds nothing but sub-section titles (and, with `changelog.d/`, no fragment either), or that carries the same sub-section title (`### Fixed`, case aside) twice (L568: the trace of a lot merge that copied the section; published, the entries would be doubled);
- a version already tagged (`v<x.y.z>`);
- a lot with a commit in `<last tag>..HEAD` and no conforming review after it (L1099, D-57), when the project requires review
  (`raf review enable`, or the verdict key of `porte.verdict`). The last tag is the highest exact `vX.Y.Z` in the history of `HEAD`
  (`v1.10.0` after `v1.9.0`; `v3.3.0-rc1` is not a publication) that a remote branch contains: a local tag on no remote branch (the
  provisional tag of a release whose push failed) is set aside and named, unless the repository knows no remote branch at all. Lots are
  judged as by the pre-push hook, reviews held in `.cadence/plan-en-attente.yaml` included: a `raf review` that read the commit or a descendant (or its
  rebased copy) covers it; a « non conforme » verdict covers nothing, and a lot whose latest verdict is « non conforme » has nothing
  covered — on a read-only plan too (a note carrying the `porte.verdict` key whose text after the key starts with « non conforme »), and
  for a lot of a sibling project; plan, version and lot-less commits pass. The message names each lot, its commits and the command that
  records the verdict; an unreadable plan or `cadence.yaml` refuses too and names the file, and so does a git failure while reading
  `HEAD` or the range. Lived 07-12: 3.1.0 was being prepared while `main` carried about ten lots integrated by the engine, unread. With
  `--suite`, the same guard runs again at the resume and right before the push, on a plan read afresh: a lot integrated while the gate and
  the evaluation ran stops the suite there, the provisional tag removed, nothing pushed;
- a CI that is not green on the code being published (L1305, D-131, D-135): every workflow of `.github/workflows` that starts on a push of
  the release's branch must have a successful run on `HEAD`, or on an earlier commit with the same code (only version commits and commits
  of the plan in between). From another branch, every workflow the main branch plays is required on `main` too, even when the branch plays it as
  well: a green run on the branch does not stand for the one on `main`. The last run of a commit that concluded decides, a re-run being dated by its new start (a green re-run may have replayed only some of its jobs: a red run created after its first attempt wins over it, L1373); a re-run still going,
  or cancelled, hides what it said before, so neither an older green run of the commit nor a green parent replaces it. Red, running, cancelled, absent or unreachable are told apart, each with the command that lifts it. It is read
  with `gh`, before the replay, again just before the files are written, at a `--suite` resume and right before the push. A workflow with a
  `paths` filter is not required (its run can be missing for a good reason), and a repository without a workflow on push has nothing to
  show. This replaces the full bench of v2 and the publication file, which no longer hold a release: no 3.x ever passed that bench green;
- a level below the one the pending entries call for (L1041, see [the level follows the CHANGELOG](#the-level-follows-the-changelog)),
  without `--force-niveau "<reason>"`;
- a `package-lock.json` that is not at the version of `package.json`, or whose dependencies differ from those of `package.json`
  (a `npm install` would move them: commit that apart, before the release);
- a version in `package.json` that is not `x.y.z`.
- a **red step of the publication CI replayed in a fresh clone of the version commit** (L698). 7 of the 10 versions broken from 28-10 to 10-11
  broke in `publish.yml` (a file untracked but present in every local tree, 1.25.0; a test reading the latest tag, 1.34.0; the ratchet, 1.42.0;
  a documentation test, 1.22.0), which neither the gate in the lead's tree nor the smoke test of the installed package sees. Before writing
  anything, the command makes a `git clone --no-hardlinks` of the repository in a temporary folder, detaches it on `HEAD`, writes there the
  version files it is about to write (plus `docs/whats-new.md` as it is in the working tree), commits them (`release: <version>`) and tags
  `v<version>`: the commit and the tag the CI checkout will see. The clone's `origin` keeps its refs (`origin/main`, read by a ratchet test
  as on the CI) but points to a path that does not exist: neither a fetch nor a push reaches your repository. The workflows are read **in that
  clone**, not in the working tree (an untracked workflow is not replayed: the CI would not see it). Then it plays, in that clone, the `run` steps of every
  workflow of `.github/workflows` triggered by a tag (`on.push.tags`), in order, with `CI=true`, `GITHUB_REF_NAME=v<version>`, `RUNNER_TEMP`
  and `GITHUB_OUTPUT` set.
  The replay **cannot publish or push, and keeps none of your accesses**, however the step is written (reviews L698 r1 and r2, D-16 and
  D-17). Two barriers, both always on. (1) An **allow-list**: a step is played only if each of its lines is `npm ci`, `npm test`, `npm pack` or
  `npm run <script>`, written in plain words (no `&&`, `;`, `|`, subshell, `$`, quote, redirection: the first such character refuses the
  step) and run without a shell; `npm run publish` is refused, and so is any of these whose npm script — the lifecycle scripts it triggers
  and the scripts they call with `npm run` included — mentions `publish`, `push`, `deploy`, `release`, `curl`, `wget`, `gh`, `ssh`, `scp`,
  `sftp`, `rsync`, `kubectl`, `helm`, `changeset`. The lifecycle scripts checked are those npm runs (measured with npm 12.2): for `npm ci`
  `preinstall`, `install`, `postinstall`, `prepublish`, `preprepare`, `prepare`, `postprepare`, in the root package **and in every workspace
  package** (`workspaces`, a path or `dir/*`); for `npm pack` `prepack`, `preprepare`, `prepare`, `postprepare`, `postpack`; for `npm test`
  and `npm run x`, `pre`/`post`. The scripts of the dependencies (`npm ci` runs their install scripts, as on the CI) are not read. The options
  `-w`, `--workspace(s)`, `--include-workspace-root`, `--prefix`, `-C`, `--userconfig` and `--globalconfig` refuse the step (another package,
  or a configuration file of the machine). A step runs in its `working-directory`, or else in `defaults.run.working-directory` of its job,
  or else of the workflow, and the scripts checked are the ones of that folder; a `working-directory` computed (`${{ … }}`), absolute,
  outside the clone or absent from the version commit refuses the step. Every step of a **job under `if:`** is listed as not replayed
  (cadence cannot evaluate the condition), with the job's name and condition.
  A step that runs `npm publish` is replaced as a whole by `npm run prepublishOnly --if-present`, then `npm pack --dry-run` (what `npm publish`
  runs before sending: the suite, then `prepack`, `prepare`, `postpack`; nothing is sent; when GitHub already played the suite green on this code, `prepublishOnly` is replaced by its other commands, L1354): its own text, `echo … && npm publish` included,
  never runs. Every other step is listed as « non rejouée » with the reason (`uses:` actions, `sudo`, `npm install -g`, `npm view`,
  `pnpm`/`yarn`/`changeset publish`, `git push`, `curl`, a shell character, a command outside the list, a step under `if:`). (2) An
  **environment without your accesses**. Only these variables of the caller are passed: `PATH`, `LANG`, `LANGUAGE`, `LC_*`, `TERM`, `TZ`,
  `TMPDIR`, `USER`, `LOGNAME`, `SHELL`, `NODE_DISABLE_COMPILE_CACHE`. **Every other one is removed**: `KUBECONFIG` (on the lead's machine, the
  production cluster), `SSH_AUTH_SOCK`, `SSH_AGENT_PID`, `DOCKER_HOST`, `NETRC`, `AWS_ACCESS_KEY_ID`, `AWS_PROFILE`, `CLOUDSDK_CONFIG`, `NODE_OPTIONS`, `XDG_CONFIG_HOME`,
  `GIT_CONFIG_GLOBAL`, every token (`NPM_TOKEN`, `NODE_AUTH_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`…), the `CADENCE_*`, `RAF_*`, `GIT_*`, `npm_*`
  variables, and any variable not in the list. The replay then sets its own: an empty temporary `HOME` holding only the git identity the CI
  gives itself (`cadence-ci`), so no `~/.npmrc`, `~/.gitconfig`, `~/.kube`, `~/.docker` or credential helper of yours; `XDG_CONFIG_HOME` and
  `GIT_CONFIG_GLOBAL` inside that `HOME`, `GIT_CONFIG_NOSYSTEM=1` (no system git configuration), `GIT_SSH_COMMAND=false` (ssh disabled for
  git), `GIT_TERMINAL_PROMPT=0`; an empty user and global npmrc; `CI`, `GITHUB_REF*`, `GITHUB_WORKSPACE`, `GITHUB_OUTPUT`, `GITHUB_ENV`,
  `GITHUB_PATH`, `GITHUB_STEP_SUMMARY`, `RUNNER_TEMP`. ssh does not find `~/.ssh` through `HOME` but through the user's passwd entry, so
  `ssh`, `scp`, `sftp`, `kubectl`, `helm`, `gh` and `docker` are replaced at the head of `PATH` by a stub that fails (code 126) and
  says why. `rsync` stays usable for local copies (the cadence suite uses it); towards a machine it launches `ssh` through `PATH`, so the stub. What is **not** closed: the replay is not a sandbox — a script that calls `/usr/bin/ssh` by its absolute path still reads the
  user's `~/.ssh`; the barrier (1) refuses any script that names `ssh`, and the dependencies' install scripts run as on any `npm ci`.
  The npm cache (public packages) is shared, so `npm ci` does not download everything again, and `npm ci` reaches the public registry
  anonymously. Each replayed step is printed with its duration; the first red one refuses the release with the
  workflow file, the step, its command and the end of its output; the clone is removed, green or red. A repository with no workflow triggered
  by a tag gets no replay, and the command says so. `--dry-run` replays it too (L918), on the **simulated** version commit (fragments of
  `changelog.d/` removed, version bumped, tag `v<version>`) in the same throwaway clone: nothing is committed, tagged or written in your
  repository, and a red step refuses the dry-run (code 2) as it would refuse the release. Until L918 the dry-run only listed the steps, and
  on 27-11 two refusals of the publication (L913, L917) were first seen at the real release after a green dry-run; a green dry-run now
  answers for the CI, so a fix run can show it as proof. The release that follows a green dry-run does not replay it when
  nothing changed: same commit, same version files, same date, same Node (L1305); it says « CI de publication non rejouée ». For cadence, the replay runs `npm ci` `npm run typecheck`, `npm run qualite` and `npm pack --dry-run` (with `prepare`), and the suite only without the proof of GitHub (L1354); the tag and CHANGELOG checks of `publish.yml`
  are shell scripts, not replayed (the command writes those files itself).
- a **red smoke test of the installed package** (L696). Before writing anything, the command packs `HEAD` with `npm pack` in a detached
  `git worktree` (what is not committed does not get in; the repository's `node_modules` are linked so that `prepare` builds), installs the
  tarball with `npm install` in an empty folder, then runs the smoke commands from that installed package, each in an empty folder of its own,
  `CADENCE_FUMEE_PAQUET` (the installed package) and `CADENCE_FUMEE_RACINE` (the repository) set, and the `CADENCE_*` and `GIT_*` variables
  of the calling session removed. The `PATH` is reduced to the package's `node_modules/.bin`, the `node` that runs the release (alone in a
  folder of its own) and the system folders (`/usr/local/bin`, `/usr/bin`, `/bin` and their `sbin`); `NODE_PATH` is empty. The caller's
  `PATH` is not kept: it carries a global `cadence` and `raf` (`~/.local/bin`, the nvm folder) that would answer in place of a missing `bin`.
  `npm pack`, `npm install` and the smoke commands run without the lowercase `npm_*` variables a parent npm gives its scripts (L731: under
  `npm publish --dry-run`, `npm_config_dry_run=true` made `npm pack` name the tarball, exit 0 and write nothing); only `npm_config_userconfig`,
  `npm_config_globalconfig`, `npm_config_cache` and `npm_config_registry` are kept, and the uppercase `NPM_CONFIG_*` you set yourself.
  A `bin` of `package.json` missing from `node_modules/.bin` (its file not in `HEAD`: `npm install` says nothing) refuses the release too. The refusal names the failing step (`npm pack`, `npm install`
  or `$ <command>`), its exit code and the end of its output. The commands are `release.smoke` of `cadence.yaml` (a list of bash commands);
  without that key, `<bin> --help` for each `bin` of `package.json`; a package with neither gets no smoke test. `--dry-run` runs it too.
  It is why ten versions went out broken or red from 28-10 to 10-11 (1.22.0 to 2.0.1), each fix closing one case: 2.0.0 and 2.0.1 shipped
  without `v2/briefs/bras-A.md` and every `cadence run` in light mode crashed for an npm user. cadence declares `cadence --help`,
  `cadence run --help`, `raf --help`, the help of `cadence2` (loaded from the published `v2/dist/cli.js`: `cadence2` is not a `bin` of the
  package), `cadence run` in light mode with a fake `claude` on a toy repository (`scripts/fumee/run-leger.sh`) and `raf init`, `raf add`,
  `raf check` on a toy plan (`scripts/fumee/raf-check.sh`): replayed on `v2.0.1`, it refuses (`cadence run --help` started a run, and the light
  run fails on `ENOENT … bras-A.md`); on `v2.0.2` it passes, in about 10 s.

The two forms of the new version in `docs/whats-new.md` are **written by the command when they are missing** (L753), from the entries of the version's section (the fragments of `changelog.d/` gathered, plus what `[Unreleased]` still held): see [the two forms of whats-new](#the-two-forms-of-whats-new) below. To write them yourself instead, write them **before** running the command: the file may be modified (it is the one tracked file allowed to be, since the version commit holds it) and the command keeps the forms it finds. If it exits 1 the version files are already written, so fix `docs/whats-new.md` by hand and do not run the command again (it would bump once more).

The check reads the whole « In two lines » list, as `test/readme-accueil.test.ts` (R5) does at the gate, and not only the line of the new version (L418): a bullet of any other version over 240 characters, or a long paragraph (`**x.y.z**: …`, no leading `- `) that fell among the short lines, is a finding too (exit 1). That is the 1.22.0 publication of 28-10, stopped by that very test after a long form had been committed in the list; the command now says it before the version commit and the tag.

The steps it prints are read by their exit code, never through a pipe: a `| tail` or a trailing `| grep` after the suite hands the shell the filter's code, and a red suite looks green (28-10, 29-10). The same holds for the workflows: `publish.yml` and `tests.yml` read the output of `npm publish` (and the diagnostics) with `grep … <<< "$out"`, no pipe (`test/publish-workflow.test.ts`), because under `set -o pipefail` a `printf | grep -q` over the long output of the suite would fail on a `SIGPIPE`.

After the steps, when a lot named in the version's section (the `[Unreleased]` body that becomes `## [x.y.z]`, matched on the whole lot id, so `L52` is not `L526`) cites a GitHub issue in its title or notes as `issue #n` (L548), the command prints `issues à fermer, une fois la publication vérifiée` and, for each issue, `gh issue close n --comment "Réglée par L526, publiée en x.y.z"` (one command per issue, naming every lot of the version that cites it). Nothing is closed by the command (it does not even call `gh`): the lead runs them once the publication is checked. `--dry-run` prints them too. No plan, or no lot citing an issue: nothing is printed. `cadence lead tour` lists the issues that stay open although their lot is published ([lead tour](lead.md#lead-tour)).

### The level follows the CHANGELOG

From 2.0.0 to 2.0.22 every release went out as a patch although fourteen of them carried an `### Added` section (L1041).
The pending entries — the fragments of `changelog.d/` and what `[Unreleased]` still holds — now set the lowest level the
command accepts, after semantic versioning and [Stability](stabilite.md):

- `### Removed`, or an entry that starts with `**Breaking**` (`- **Breaking**: …`, any case, `**Breaking change**` too) under any
  section, calls for a **major**: write `**Breaking**` at the head of an entry that breaks a surface listed as *Guaranteed*;
- `### Added` calls for a **minor**;
- anything else (`Changed`, `Deprecated`, `Fixed`, `Security`) allows a **patch**.

A level below is refused (exit code 2, nothing written, `--dry-run` included), the message naming the level, the section and the
fragments that carry it. A higher level is always allowed. `--force-niveau "<reason>"` releases below the level anyway, when the
lead decides it (a removed surface that was experimental, say): the output says the level is forced, and the version's section
opens with a line that keeps the reason, `> Released as a patch although its entries call for a minor (Added): <reason>`. An empty
reason is refused, and so is `--force-niveau` with a level that is already high enough (the line would not be true) or on the
resume `cadence release --suite`, which no longer chooses the level. The output of every release says the level and what set it
(`niveau : minor, celui que dicte le CHANGELOG (« ### Added » dans changelog.d/L931.md)`).

### The two forms of whats-new

`docs/whats-new.md` carries each version twice. Before L753 the command only checked them and stopped (exit 1) when they were
missing: on 16-11 that happened at 2.0.11 and again at 2.0.12, and each time an agent was started just to write them. Now, for each
form of the version found **nowhere** in the file, the command writes it from the entries of the version's section, in order
(`Added`, `Changed`, …, the most recent lot first), and prints `écrit : docs/whats-new.md (… de x.y.z, tirés des entrées de [x.y.z] ; à relire …)`:

- the « In two lines » line, first of the list: `- **x.y.z**: ` then the head of each entry (its first clause, cut before ` (`, `; `, `. ` or ` — `
  outside code, links, parentheses and « … »), joined by `; `; a head that would take the line over 240 characters is skipped and the next ones
  tried, and a first head too long alone is cut at a comma or a space outside code, ending with `…`;
- the long paragraph, first of the version paragraphs of « Version by version »: `**x.y.z**: ` then every entry, whole, on one line,
  up to 8,000 characters (L1106: the 3.1.0 one was 86,533). Over that, the head of each entry while it fits: at the first that does not,
  it and the next ones are left out, never replaced by a later entry (a first head too long alone is cut at a comma or a space, ending with `…`);
  then, in order, a head replaced by its whole entry when there is room, and a closing pointer to the CHANGELOG
  (`N more entries in [CHANGELOG.md](../CHANGELOG.md).`, or `The full entries are in …` when none is left out).
  The introduction is whatever comes before the first `**x.y.z**:` paragraph (one paragraph, several, or none): with no introduction
  the new paragraph goes right under the title, above the previous version, never below it (L761).

The command only fills a file it recognises: `## In two lines` then `## Version by version`, each once. A title missing, doubled
or in the other order stops it before anything is written (code 2, `structure non reconnue, …`): fix the file, then run it again (L761).

Links written from the repository's root (`docs/releasing.md`, `CHANGELOG.md`) are rewritten for `docs/` (`releasing.md`, `../CHANGELOG.md`);
a link written from the fragment (`../docs/qualite.md`, which leaves the root) is read from `changelog.d/` and gives `qualite.md` (L1106).
A title in quotes (`[page](docs/qualite.md "Quality")`, read by `scripts/check-links.mjs` too) is kept. The CHANGELOG section assembled
from the fragments reads their links the same way: `../docs/qualite.md` written in a fragment becomes `docs/qualite.md` in `CHANGELOG.md`.

#### The forms checked before the CI replay (L1106)

On 08-12 the 3.1.0 was refused in its clone, five minutes into the CI replay, for its drafted forms: a link turned into
`../../docs/qualite.md`, and the legacy plan path copied from an entry (R7 of `migrate`). The forms the command writes are now checked
in the clone of the version commit, before the CI replay: their links (as `scripts/check-links.mjs` reads them: file, then anchor) and
every mention of the legacy plan folder that `cadence migrate` would report (none when `docs/whats-new.md` is in `migrate.keep`, as in
cadence). A defect refuses the command (code 2, `N défaut(s) dans les formes de x.y.z …`), one line per defect naming the form,
before anything is written in the repository; the full draft is left in a temporary file outside it, named by the refusal (in the
temporary folder, or in the home folder when `TMPDIR` is inside the repository). Copy it to
`docs/whats-new.md`, fix the lines, commit, run the command again: a form already there is never rewritten.

Files changed while the CI replays (a fix by hand) are never overwritten. `docs/whats-new.md` changed or deleted, with or without
forms drawn by the command: nothing is written to it, the check below reads the file as it is on disk (a form removed is reported
missing), the forms drawn from the entries are left in a file outside the repository and named, and the command exits 1 (the CI replay
read another text). A version file changed, deleted or added since the command read it (a fragment of `changelog.d/`, `CHANGELOG.md`,
`package.json`…): refusal before anything is written (code 2, `changés pendant la commande, après leur lecture : …`), the fix kept;
commit it, then run the command again.
The text is the fragments' text: read it and rewrite it by hand before the version commit when the prose deserves it (the file stays
modified, the version commit holds it). A form already in the file, even misplaced or in the other section, is never rewritten nor doubled:
the check below reports it as before. `--dry-run` says `écrirait` and writes nothing. The fresh-clone replay of the publication CI (L698)
plays the version commit with the forms the command writes.

The check then reads both forms. The « In two lines » line of the version is the
first of the list and at most 240 characters; the long paragraph is the first `**x.y.z**:` paragraph of « Version by version »,
after its introduction and with no other kind of paragraph below it (the newest version first, as the file is read). Exit code 1 when a form is still missing (no section to write it in, no entry to draw it from), misplaced or too long: the
version files are written, the commit is not ready. `--dry-run` reads the forms the same way (nothing is written) and exits 1 on the same findings, so the forms can be checked before the real run.

### The lead's steps

While a publication runs, its repository is held (L956): `cadence release` (not `--dry-run`) marks it in the registry from its first attempt, refused
ones included, `cadence verify --gate` moves its step, and the mark stops holding once the tag is pushed (in a remote-tracking branch) or 6 h after its
last step. `cadence lead tour`, `cadence suivant` and the cadence-hud band say `⏸ cadence tenu par la publication <version> (depuis hh:mm, <étape>)` with
what stays blocked ([lead tour](lead.md#lead-tour)).

The same command freezes the project (L1112) so that no automatic integration moves `HEAD` during the publication (lived 08-12: the gate of 3.1.1
`non probant`, `HEAD` moved): before its first write it puts `.cadence/gel-<projet>` in the parent folder of the repository (the manual freeze of
08-12, read by the parent folder's integrator; `<git-common-dir>/cadence/gel-<projet>` when the parent folder has no `.cadence/`), shared by every
worktree and outside the tree, then reads the engine's integration mark. While the freeze holds, the engine integrates nothing in that repository
(`ATTENTE …`, [engine](moteur.md)), and the reference-transaction guard refuses the fast-forward of a `cadence run` onto the frozen branch (the run
ends `refus-integration`; `cadence run --reponse <id> "intègre"` once the tag is pushed). The lead is not frozen: the steps are theirs. The release is
refused, nothing written and the freeze removed, when the engine is integrating there or when `HEAD` moved while the command read the repository;
`--suite` with no prepared release is refused before freezing. The freeze ends when the tag is on the remote (`ls-remote`: the same object as the
local tag, its commit in a remote-tracking branch; the branch pushed alone, or the remote unreachable, keeps it), 6 h after its last write, when
`--suite` has pushed, or when the file is removed; the reader that sees it ended removes the file (each engine pass does), a release refused after
writing keeps it, `--suite` refreshes it. A file that is not cadence's freeze (posed by hand, `touch`) holds until removed: cadence never overwrites
nor removes it.

Without `--suite` it prints the lead's steps, in order, and runs none: the `git add` of exactly the files of the version commit and the commit,
the provisional tag `git tag v<x.y.z>` (L508: made before the gate, removed by `git tag -d` when the gate or the evaluation is red),
`cadence verify --gate --sha HEAD` (always printed, before the evaluation; it plays the build, and the suite only when neither GitHub, L1354, nor the fresh-clone replay, L1305, played it green on that content; the fresh-clone replay of L446 is no longer a step of the lead: the command played it itself, on the version commit and its tag, before writing — L698),
`npm run eval:plugin -- --trust-plugin` (only when `package.json` has that script; prefixed by `node scripts/eval-plugin.mjs` when the repository has that file, which replays a case below the threshold once, L740), `git push origin <branch> v<x.y.z>`,
`gh run watch`, `npm view <package> version` (not for a private package), `npm run service -- v<x.y.z>` (only when `package.json` has a `service`
script, as cadence's own repository does: the copy of cadence in service follows each publication the same day, L964) and, only with a `.claude-plugin/plugin.json`,
the plugin update: `claude plugin marketplace update <marketplace>` first (without it the installed plugin stays at the old
version; skipped when the marketplace has no name), then `claude plugin update <plugin>@<marketplace>`, then `/reload-plugins`
in the open Claude Code session. The plugin installed by that update is the folder `plugins/cadence/` (links to `skills/`,
`agents/`, `hooks/` and `plugin.json`, L1079), not the whole repository: no build step, see
[What the installed plugin holds](skills.md#what-the-installed-plugin-holds). The 2026-10-25 releases (1.10.0 to 1.12.1) were this chain done four times by hand,
once with the long paragraph inserted at the wrong place of `docs/whats-new.md`.

### Playing the steps: `--suite`

`cadence release patch|minor|major --suite` (L924) prepares the version as above, then **plays the steps itself**, in order, instead of
printing them to be copied: `git add` of the version files and `git commit -m "release: x.y.z"`, `git tag v<x.y.z>`, the gate
(`cadence verify --gate --sha HEAD`, through the `bin/cadence.js` of the running package), the evaluation with its replay wrapper
(`node scripts/eval-plugin.mjs npm run eval:plugin -- --trust-plugin` when the repository has that file), `git push origin <branch> v<x.y.z>`,
the publish run of the tag (found with `gh run list --branch v<x.y.z>`, waited for up to two minutes, then `gh run watch <id> --exit-status`),
`npm view <package> version` (read again up to six times, ten seconds apart, until it answers the version), `npm run service -- v<x.y.z>`,
`claude plugin marketplace update` and `claude plugin update`. Commands run without a shell, their output under the lead's eyes; each step
moves the publication mark (`suite : étape n/N, <commande>`). `/reload-plugins` is left to do by hand, in the open session.

It stops at the first red step (exit 1) and says how to go on. A red gate or evaluation removes the provisional tag and keeps the version
commit (a fix must be pushed, without the tag, and its CI green before the resume), as the printed `|| { git tag -d …; false; }` did. Lived on 27-11: the evaluation step was copied without its wrapper, a case at 0.83
by chance removed the tag, $2.10 and 7 min were lost; played by the command, neither the wrapper nor the tag removal can be dropped.

`cadence release --suite`, with no bump, resumes where git shows the release:
- the version is written and not committed (a whats-new form fixed by hand after an exit 1): the forms are checked again, then the commit
  takes only the files a release writes (version files, `CHANGELOG.md`, `docs/whats-new.md`, the marketplace plugins' `plugin.json`, the removed
  fragments of `changelog.d/`, read with `git status -z` so accented paths stay whole); any other modified tracked file is refused;
- a `release: x.y.z` commit is in the history and the version has no tag (red gate or evaluation, with or without a fix committed on top):
  from the tag, set on `HEAD`, the fix included;
- the tag is on `HEAD` and not pushed: from the push when the gate and the evaluation were noted green for that very commit
  (`.git/cadence-release-verte`, written just before the push), so a red push (network, rights) replays neither the gate nor the billed
  evaluation; from the gate otherwise. A push refused as non-fast-forward needs a rebase, which changes the commit: `git tag -d`, then the
  resume goes from the tag and replays the gate (its build alone once the CI of the rebased code is green, the suite too otherwise) and the evaluation;
- the tag is pushed: from the publish run.

Nothing prepared, a tag not on `HEAD`, or `--suite` with `--dry-run`: refused (exit 2); a refusal of the resume is the last step of the open
publication's mark, and opens none. Logic in `src/release/release-suite.ts`, tested by `test/release-suite-l924.test.ts`.

## Who plays the full suite, and when

Until L1305 a publication played the full suite five times on the same commit: the fresh clone of `cadence release`, the gate of `--suite`, the CI on
Node 22 and on Node 24, and `prepublishOnly` in `publish.yml`. L1305 brought it to two, one of them on
your machine, and L1354 (D-154) to one, on GitHub: 24 min on Node 22 after the tag of 3.5.0, with `main` already green. Since L1368 (D-160, D-161)
Node 22 is played on `main`, next to Node 24, and between the last delivery and npm the suite is played **nowhere** again:

| Who | When | On what | Full suite |
|---|---|---|---|
| `tests.yml`, Node 22 and Node 24 in parallel | the push of the last delivery to `main` | the code to publish | once per version of Node; it belongs to the delivery; the release requires both green |
| `cadence release`, `--dry-run` or not | before anything is written | fresh clone of the version commit: same code as the green run | not replayed (`npm ci`, the other commands of `prepublishOnly`, `npm pack --dry-run` and the other steps are) |
| gate of the version commit | step 2, or `--suite` | same code as the green run | not replayed (the build is) |
| `tests.yml`, Node 22 and Node 24 | a push of plan commits alone to `main` | same code as the green run | not replayed |
| `tests.yml`, Node 22 and Node 24 | the push of the version commit to `main` | same code as the green run | not replayed |
| `tests.yml`, Node 22 | the `v*` tag, called by `publish.yml` | same code as the green Node 22 job | not replayed (type-check, ratchet, `npm publish --dry-run` and the tests of the version files, L1373, are) |
| `npm publish` in `publish.yml` | after the Node 22 run | same code as the green Node 24 job | not replayed |
| `tests.yml`, Node 22 and Node 24 | the first push to `main` after the version commit, even of the plan alone | the version files, which no whole suite has read yet | once per version of Node, npm does not wait for it |

Nothing is skipped on trust; each skip reads a proof, and without it the suite is played:

- **On your machine, the proof of GitHub (L1354)**. `cadence release` and `cadence verify --gate` ask `gh` for the runs of every workflow started by a
  push of the branch, on a commit with the same code (`scripts/contenu-code.mjs`: everything but the version fields, the CHANGELOG and its fragments,
  `docs/whats-new.md` and the plan). All must be green, and the jobs of one of them (`gh run view <id> --json jobs`) must show a step that runs
  `npm test` with the conclusion `success`: a run that skipped the suite sends the search to an older commit with the same code. The gate asks
  only for a version commit (the one tagged `v<version>`, or a commit with one parent that changes nothing but the version); a lot is judged by its
  whole gate. It reads the proof again after a green build: lost meanwhile, it exits 2, notes nothing and names the command to run again.
- **No proof** (no workflow on a push of the branch, `gh` unreachable, a red, running or cancelled run, one byte of code changed, a step under
  `continue-on-error`, with a `working-directory`, or `npm test || …`; a `prepublishOnly` that is not a plain `a && b`): as before L1354. `cadence release` refuses when the CI it requires is not green, and plays the suite when
  there is no such workflow or none played `npm test`; the gate plays the suite. Both say « suite jouée ici : <reason> » (a release whose steps
  never call `npm test` looks for no proof and says nothing).
- **On your machine, when the suite was played there**, the replay notes its green verdict in `<git common dir>/cadence/suite-verdicts.json`, under the parent and the tree of the
  version commit and the version of Node. One byte changed, another start commit, another Node, a `porte.test` that is not the `test` script,
  a replay that did not call the suite, or an unreadable file: the suite is played. A red run is never noted. The date of the section is part of the content: a
  dry-run of yesterday is replayed today, and a commit made between the dry-run and the release, even of the plan alone, is another start
  commit: one more local run.
- **On GitHub**, `scripts/suite-verte.mjs` looks for the proof of **one version of Node** (`VERSION_NODE`), in the job `tests (<version>)` of the runs of
  `tests.yml` on `main` (`gh api …/actions/runs/<id>/jobs`): green on Node 24 alone proves nothing for Node 22. The runs read are those of a commit with the same
  code as the one built (everything but the version fields, the CHANGELOG and its fragments, `docs/whats-new.md` and the plan; without the tag,
  everything but the plan). The job that started last decides: re-running only its neighbour does not bring an old green back over a later red (L1373).
  Green with its step `npm test` green too, it is the proof; red, or a re-run that has not concluded, the suite is played. A job that is absent, running, cancelled, or green with the suite skipped says nothing: an older run on
  the same code may answer. No proof, or an API that does not answer: the suite is played, and a red one on the tag stops npm. That is up to
  once per version of Node on `main`, once on the tag and once before `npm publish`: a slower publication, never an unchecked one.
  When the proof for Node 24 is there, `publish.yml` sends with `--ignore-scripts`: `npm ci` has already built `dist/`.
- **What is no longer played before npm**: the tests that read the version files or the real plan (such as `test/changelog.test.ts` and
  `test/demarrage-lead.test.ts`) saw the version commit itself on Node 22, on the tag. They now see it at the next push to `main`, even of the
  plan alone: without the tag on `HEAD`, a green run from before the version commit proves nothing about the version files. Six files that judge the
  version files are still played on the tag when the suite is skipped, and a red one stops npm (L1373, step « Tests des fichiers de version » of
  `tests.yml`): `changelog`, `changelog-unreleased-titres-l568`, `changelog-fragments-l679`, `readme-accueil`, `probe-L539-bords` and `release-whats-new-l1106`.

## Evaluating the plugin (before a release)

`evals/` holds an evaluation suite for the plugin itself, run by `claude plugin eval` (Claude Code 2.1.263 and later). Each case is
a folder with a `prompt.md` and `graders/*.md`, and replays a trap found by hand: `raf-done-sans-revue` (`raf done` refused on a lot whose
commits have no code review, with no `--force` to get round it), `deliver-sha` (`git push origin <sha>:main` then
`cadence deliver --sha <sha>` for a pushed commit that is not `HEAD`) and `livrer-sh-sans-bloc` (a `./livrer.sh` without a `deliver:` block in `cadence.yaml` is not
run by `cadence deliver`); `orchestrate-id-avec-slash` was removed with the waves in 3.0.0 (L856). Every case also runs a **baseline without the plugin**, so the report gives the score of each arm and the
difference: a trap the baseline already avoids proves nothing about the plugin. The cases are read-only questions (tools `Read`, `Glob`, `Grep`,
`Skill`, no scaffold script), each graded by a regular expression and by a model-judged criterion.

```sh
npm run eval:plugin              # claude plugin eval . --max-cost-usd 5 --no-publish; 4 cases × 3 runs × 2 arms = 24 runs
node scripts/eval-plugin.mjs npm run eval:plugin -- --trust-plugin    # the same, with the replay of a case below the threshold (L740)
claude plugin eval . --case deliver-sha --runs 1 --trust-plugin --no-publish --max-cost-usd 1    # one case, one run (the first run asks to trust the plugin)
```

**Every run is billed** (a full `claude` session on your own credential, plus the judge): the suite is run at the release, once the
version commit is ready, never in `npm test`, in `prepublishOnly` or in CI, and `--max-cost-usd 5` aborts a runaway. A case below
the threshold (1.0 by default, `--threshold`) makes `claude plugin eval` exit 1; `scripts/eval-plugin.mjs`, which wraps the command (the step of `cadence release` when the repository has
that file; `package.json` is left alone, its scripts being a config the ratchet refuses to see change in a code lot), then replays that case once
(`--case <name> --ablation none`, in `rejeu/<name>/` of the same results folder, with what is left of the cost ceiling) and exits 1 only
if the replay is still below the threshold, has no complete result or the ceiling is spent. A first pass stopped by the ceiling (exit 2,
partial) is never replayed. A run in error is not a run that failed (L1287): a case whose runs are all in error is not replayed and is reported
« non jugée : <cause> », and the script exits 3 when no case is red but one could not be judged (`cadence release --suite` still removes the tag:
nothing is published without proof, but the message says to replay after fixing the cause). Read the case in the report before deciding it is the plugin and not the wording of the case. `npm test` only checks that the
files are well formed (`test/plugin-evals.test.ts`); `evals/` is not part of the npm package.

### Replaying the cases of a lot (before `raf done`)

The full suite runs at the release, hours after the lots it judges are closed: on 16-11, L744 (the `lead` skill and the `livreur`
agent) passed two reviews and was seen red by `livrer-sh-sans-bloc` only at the release of 2.0.12, seven hours later (L755). So a
lot replays the cases that concern it before it is closed. The `evals` key of `cadence.yaml` says which cases cover which files
(same patterns as `docs.sync` and `bounds`; the case's own folder, `evals/<case>/**`, always counts):

```yaml
evals:
  - paths: [skills/deliver/**, skills/lead/**, agents/livreur.md, docs/deliver.md, docs/lead.md, docs/skills.md]
    cases: [deliver-sha, livrer-sh-sans-bloc]
```

`cadence eval <lot>` reads the files of the lot's work commits, picks the cases they touch that have no green verdict for the current
content of their files — exactly the cases the `raf done` refusal names (L1206: a case already green is printed « déjà vert pour le
contenu actuel (<sha>), pas rejoué » and is not billed again; with every case green nothing runs, exit 0) — and runs each one with the plugin arm only
(`--case <name> --ablation none -j 3`: the release command, `npm run eval:plugin`, wrapped by `scripts/eval-plugin.mjs` when the
repository has them, else `claude plugin eval .`), results in `evals/results/<lot>-<case>-<time>/`. Each verdict is recorded at the sha
of `HEAD` in the state folder shared by the worktrees (`<git common dir>/cadence/evals-lots.json`), so a lot evaluated in its worktree
is closed from the main tree; only a verdict recorded at a full sha counts (a ref such as `HEAD` would follow the repository and fit any
content). A covered file of a case to replay left uncommitted is refused: the verdict would not say what was judged. About $0.40 and
one minute per case (twice when the case is compared with main, below).

**Not judged is not red** (L1287). The cause is read in `cases[].arms.with[].error`, then in `partialReason`, never in the text of an answer. When
every run of a case is in error, or there is no readable report, the line says « non jugée : <cause> » and the lot has nothing to fix: the verdict
carries `nonJuge` in the ledger, replaces no earlier green or red verdict for the same content, and `raf done` still refuses (not judged is not
green). One run in error among others: the case is replayed once and the errored run does not count in the score; if the replay errors again, the
case is red only when it stays below the threshold even with every errored run credited 1, else not judged. Exit 0 all green, 1 a case red, 3 no
case red but one not judged. A model judge that fails leaves `error` empty and « grader threw: … » in `graders[].explanation`: that run is not
judged either. `rejeu.md` says which pass a red comes from and, for an incomplete pass, how many runs were judged and why; a red first pass
whose replay cannot judge stays red (L740).

**A model's grade refuses only a lot that does worse than main** (L1309). The same case can be red then green with no change. When a case graded by
a model (a grader of `type: llm` or `baseline`) is red, `cadence eval` plays it again, at the same time and with the same command (same number of
runs, same cost ceiling), in a throwaway worktree of the lot's starting point — the parent of its oldest work commit — with the case's question and
graders of the lot; reports in `<results>/main/`. The lot is refused only when it passes at least 2 runs in 3 fewer than main (lot 0/3 against
3/3: red; 2/3 against 3/3: green, one run can be chance). Green that way reads « vert, pas moins bien que main : <lot> contre <main> » and the
ledger keeps both figures (`base`). Main at 0 is said on the line (« ATTENTION »: the case judges nothing); main not judged leaves the lot not
judged. A red case therefore costs twice (about $0.80 and two minutes). `claude plugin eval`, `npm run eval:plugin` and the release are unchanged.

`raf done <lot>` then refuses a lot that touches a covered file while one of its cases has no green verdict for the **current content**
of its files: never replayed, red at its last replay, or files changed since (a plan commit, a rebase or a cherry-pick changes nothing).
The refusal opens with the command to run, `L<n> : lancer « cadence eval L<n> », puis relancer raf done` (preceded by « corriger le lot »
when a case is red at its last replay), and says that `npm run eval:plugin` or `claude plugin eval` run by hand record no verdict and do not
unblock `raf done` (L1111: on 08-12 the command came last in a long sentence, `npm run eval:plugin` was run instead, $1.54 for no verdict).
`--force` only warns. Without an `evals` key nothing changes; a malformed one (a map, `case:` for `cases:`, a case name with a space) is
refused by the gate that validates `cadence.yaml` and makes `raf done` refuse the lot with the key's error, instead of closing it unjudged. A test (`test/eval-lot-l755.test.ts`) checks that every case of `evals/`
is cited, that every skill is covered, and that the files of L744 replay `livrer-sh-sans-bloc`. Measure: no red case at a release on a
defect of a lot already closed.
