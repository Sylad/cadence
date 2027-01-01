[← cadence](../README.md)

# The gate (`porte:`)

The gate is the project's own check of a commit: its **build**, then its **tests**, declared once in `cadence.yaml`
and played by cadence, never guessed. Three commands play it:

- [`cadence run`](v2/2026-11-09-cadence-run.md), after each writing session of a lot and before it integrates (with
  [`run.fastGate`](config.md#fast-gate-during-a-run-runfastgate), only the touched tests, the full suite at the end);
- [`cadence verify --gate --sha <sha>`](deliver.md#verify---gate-replay-the-projects-gate-at-a-sha-l348), the lead's
  re-verification of a sha (the `livreur` agent plays it before a push);
- the `pre-push` hook that [`raf hook install`](raf.md) sets, which asks for a green verdict at the pushed sha
  (the main branch excepted under [`push: ci`](#the-main-branch-judged-by-its-ci-push-ci-l1354)).

Since 3.0.0 (removal of the waves, L850-L856) the gate is what is left of `cadence orchestrate`: this page replaces the
gate part of the old `orchestrate-gate.md`. The acceptance tests of a screen have their own page:
[acceptation](acceptation.md).

## The key

```yaml
# cadence.yaml
porte:
  build: npx tsc --noEmit          # played first: the tests may read what it produces (L333)
  test: npx vitest run             # the suite: a string, or a list of parts (below)
  testReplay: "npx vitest run --maxWorkers=$CADENCE_TEST_WORKERS {files}"   # a red test replayed alone
  testRelated: "npx vitest related --run {files}"   # the targeted gate of cadence run (run.fastGate)
  worktreeDeps: [node_modules]     # what a throwaway copy takes from the main tree
  worktreeFiles: [.termes-prives]  # ignored files the tests read, copied into the throwaway copy and the run's worktree too (L789, L1023)
```

The known keys are `test`, `build`, `testReplay`, `testRelated`, `worktreeDeps`, `worktreeFiles`, `gate` (where it is played, and the command that installs the dependencies before it),
`accept` ([acceptation](acceptation.md)), `prodAccess` (`cadence run`), `verdict` (the pre-push of a read-only plan), `push` (below),
`spec` (`dir` of the screen sheets) and `continue` (`cadence suivant`). The reference, the old name `orchestrate:` and
**`cadence migrate`**, which renames it and removes the keys that only served the waves, are in
[config](config.md#the-gate-key-porte-formerly-orchestrate). A project still under `orchestrate:` has its gate refused
since 3.1.0 (L1040) until `cadence migrate` renames the key; with both keys the gate is refused too.

**No production from a session (`prodAccess`, L168).** A session started by cadence gets `KUBECONFIG=/dev/null` and loses
`KUBERNETES_SERVICE_HOST`, `KUBERNETES_SERVICE_PORT`, `KUBE_TOKEN`, `ARGOCD_SERVER`, `ARGOCD_AUTH_TOKEN`, `ARGOCD_OPTS`,
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_API_KEY`, `CF_API_TOKEN`, `CF_API_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
`AWS_SESSION_TOKEN`, `GOOGLE_APPLICATION_CREDENTIALS`, `AZURE_CLIENT_SECRET`, `GH_TOKEN`, `GITHUB_TOKEN` and
`GH_ENTERPRISE_TOKEN` (each variable by name, no whole prefix). `porte.prodAccess: true` lifts it. It is no barrier: the
files those variables point to stay readable by the same user.

```yaml
porte:
  spec: { dir: docs/specs }    # where the screen sheets live (the default)
```

A project without `porte.test` is flagged by [`cadence lead tour`](lead.md#lead-tour) (L327): `porte de tests absente :
porte.test n'est pas déclaré, ni cadence run ni verify --gate ne lanceront la suite · commande probable : npm test (à
déclarer en porte.test)`. The probable command is read from the repository, never run (`npm test`, `pytest`,
`mvn test`).

## The main branch judged by its CI: `push: ci` (L1354)

```yaml
porte:
  push: ci     # the only value; absent: every pushed branch needs its verdict
```

With this key the `pre-push` hook lets the main branch go to `origin` without a verdict of the gate, when a workflow of `.github/workflows`, read at the pushed
sha, starts on every push of that branch (one filtered by `paths` does not count; nor does any when the message of the pushed commit carries `[skip ci]` or another mention on which GitHub starts nothing). Nothing else moves: a sha whose gate is **red** is still refused, another
branch or another remote still needs its verdict, and the guard of the reviewed lots (`CADENCE_PUSH_UNREVIEWED`) is whole. When the key cannot apply, the refusal ends
with « porte.push: ci sans effet : <reason> ». Another value refuses the gate and the push, never a gate lifted by a typo.

The gate of a **version commit** plays its build alone when GitHub already played the suite green on the same code: see
[who plays the full suite](releasing.md#who-plays-the-full-suite-and-when).

## What the gate does with a red

- **Build first, then tests (L333).** In `verify --gate` both always run, so the report is whole. A red step names the
  failing tests the output gives (vitest/jest `FAIL`/`●`, pytest `FAILED`, go `--- FAIL:`, TAP `not ok`) and the files
  that do not load; with none, the last 10 lines of the output, and the whole output in a file whose path is printed
  (L1209, [deliver](deliver.md)); `--garder` keeps the throwaway copy on red.
- **A red test is replayed alone before it counts (L354, L842).** With `testReplay` (`{files}` required), a red test the
  output names is replayed alone; green alone, it is *unstable under load*: said, not counted red. The gate of
  `cadence run` also deduces the replay from the launcher (vitest, jest, pytest, `dotnet test`); `verify --gate` replays
  only on the declared command. Otherwise a red stays red, and the gate says nothing was replayed, and what to declare
  (L1027): `porte.testReplay` for an unknown launcher (`bash scripts/porte-tests.sh` → `bash scripts/porte-tests.sh
  {files}`, if the script passes its arguments on and its reds name their test file: a red named `porte::<suite>` gives
  `{files}` nothing to replay), a list of parts for a gate chained by `&&`, `||` or a sub-shell, where `testReplay` is
  refused; in a gate in parts, the `replay` of the part, named by its `dir`. The run gate plays a declared `testReplay` wherever the reading of `cadence.yaml` accepts it
  (a `;` or a pipe included), as `verify --gate` does. A command killed at its delay (code 124 included) or by a signal
  never has its reds replayed alone, in either gate: the rest of its suite was not played, so it stays red whatever its named reds do alone (L1345).
- **A vitest internal call timed out under load: the files in progress are replayed once (L1024).** `Timeout calling
  "onTaskUpdate"` (vitest 3) or `[birpc] timeout on calling "onTaskUpdate"` (vitest 4) is an unhandled error that names
  no test. In the gate of `cadence run`, when every unhandled error of the output is such a timeout and names its file
  (« This error originated in "…" test file »), each of those files is replayed once, whole, with 1 worker
  (`CADENCE_TEST_WORKERS=1`). Green, the file is *unstable under load* (« fichier sensible à la charge … (L1024) »):
  no correction pass. Red, or any other unhandled error, file that does not load or coverage threshold: red as before.
- **A command killed by a signal is replayed once (L932).** In the gate of `cadence run`, a command that dies of a signal
  (exit 128 + n, such as V8's « Trace/breakpoint trap », 133; not a timeout, not the memory cap) is run again whole
  before it counts; green then, the gate goes on. Killed again, the gate is red and the run is handed back (`porte-rouge`)
  **without a correction pass**: a tool crash is not a fault of the code. `cadence analyse` replays a crashed tool
  itself ([analyse.md](analyse.md)), and the gate does not replay its command a second time. A crash replayed green is
  not dropped (L1026): it goes to the run state (`signaux_rejoues`: command, code, tool) and to the end detail of an
  `integre` run, one `plantage rejoué : …` line each. The replay lives in the gate, never inside a tool script: L851 had
  put one in `scripts/qualite.mjs` and took it out (299fea53), because there the crash ended as one stderr line thrown
  away with the green.
- **A gate in parts (L512).** `test` may be a list of parts, each played in its folder, each red replayed by the `replay`
  of the part that printed it (`testReplay` is then refused). `node --test` names a red test by its title only: its
  file is read from the `location:` line (L514).

```yaml
porte:
  test:
    - { dir: backend, run: npm test }
    - { dir: frontend, run: "npx vitest run", replay: "npx vitest run --maxWorkers=$CADENCE_TEST_WORKERS {files}" }
```

- **Each command gets its share of the machine (L350), as much as the load leaves (L812).** `CADENCE_TEST_WORKERS` is the
  full share, cores ÷ session cap (at least 1), lowered to the cores the load leaves free (cores − 1-min load average), and
  never below a quarter of the full share (rounded up). On 32 cores with 2 sessions: 16 at a load of 6, 12 at 20, 4 at 79.
  A positive integer already in the environment wins and the load is not read. It is set for every command of a local gate
  (`cadence run`, `cadence verify --gate`), which writes it first with its reason:
  `porte du run : CADENCE_TEST_WORKERS=4 — charge 79 sur 32 cœurs, 0 cœur(s) libre(s) : le plancher, … ; délai de chaque commande 120 min (L812)`.
  Fewer workers, more time (L812/t1): each command's 30 min (`PORTE_MS`, `GATE_TIMEOUT_MS`) is for the full share and is
  multiplied by full share ÷ workers, up to 4 times — 120 min at the floor (the suite took 33 min at 4 workers on 23-11).
  Under a CPU quota (L1213: a systemd scope with `CPUQuota=`, cgroup v2 `cpu.max`, or a CPU affinity) the run's cores are
  fewer than the machine's, and the load average is the whole machine's: the free cores are then min(run's cores, machine's
  cores − load). 6 CPU of quota on 24 cores at a load of 11.5 gets the full share, 3, not the floor; the reason names both:
  `charge 11,5 sur les 24 cœurs de la machine, 6 cœurs pour ce run (quota cgroup ou affinité) : la part pleine, …`.
  `cadence verify --gate` says in one line a green step over 70 % of that delay
  (L1331, [deliver](deliver.md#verify---gate-replay-the-projects-gate-at-a-sha-l348)).
  The single replay of a red test gets the same number (`envRejeu`); one calculation serves every gate.
  A gate on `gate.host` computes its share from the host's cores. Cadence's own test timeouts follow the load too
  (`delaiSousCharge`, `scripts/workers-charge.mjs`): 30 s on a free machine, times load ÷ cores, up to 4 times.
  No new test of cadence judges a real time or a CPU share (L1270, D-113): 14 red runs out of 49 on main came from
  thresholds that a loaded machine crosses (a stripe gap under 60 ms, a CPU share under 0.02, a 3.5 s bound on a 2 s
  timer). A test counts events under an injected clock instead (`vi.useFakeTimers`, a fake `sleep` first on the `PATH`,
  the page animation set by hand). `test/tests-temps-reel-l1270.test.ts` refuses an `expect` or `assert` that compares
  a duration (`performance.now()` or `Date.now()` minus an instant, `process.cpuUsage`, `process.hrtime`, the clock of a
  page or of a `node -e`) with a threshold, in any `.ts` of `test/` and `v2/test/`; the 27 older ones are listed by their
  text in `scripts/tests-temps-reel.mjs`, and a list only shrinks. The golden master replay fails as soon as no case has
  finished for two case delays (`DELAI_CAS`, 60 s), naming the cases in flight: a case killed whose output a detached
  child keeps open no longer hangs it. Its test timeouts (`delaiDuRejeu`, every case at its delay) are only a backstop.

## Before and around the gate

- **A stale environment is said before the gate (L764).** A Node on the `PATH` outside `.nvmrc` / `engines.node`:
  nothing is played (code 2) and the fix is printed; `CADENCE_PORTE_ENV=jouer` plays it anyway.
- **A `node_modules` behind its `package-lock.json` is fixed by the gate (L906).** It runs `npm ci` in that folder,
  says the time added, then plays; it hands back only when `npm ci` fails, with its cause
  ([deliver](deliver.md#verify---gate-replay-the-projects-gate-at-a-sha-l348)). An up-to-date folder never sees `npm ci`.
- **An acceptance test sealed by the session that codes (L990).** Before any step, `cadence verify --gate` reads the
  commits the push would send (not under any remote ref; without remotes, not on `main`/`master`). A commit that
  changes an `acceptation-<lot>.json` (beyond `vert`) together with code, or that writes `empreintes` itself (a seal
  at creation or on a red acceptance, a fingerprint changed without a `resceaux` entry and its reason) makes the gate
  red (code 1, noted) without playing anything; each line names the commit and what to do
  ([acceptance](acceptation.md#sealed-by-the-session-that-codes-l990)).
- **A `package-lock.json` changed by the lot is installed by `npm ci` before the gate (L963).** Against `origin/main`
  (else `main`) for `verify --gate`, against its target for `cadence run`, with or without a version gap. The gate then
  marks `node_modules` with `package-lock.json`, `package.json` and npm's `node_modules/.package-lock.json`: the mark
  belongs to that `node_modules`, so a throwaway copy whose `node_modules` was not installed from the lockfile runs `npm ci`. When `npm ci` refuses the lot's lockfile, the fix says `npm install` then commit both
  files; `cadence run` hands it to the session as a red gate ([deliver](deliver.md)). A network failure stays a stale environment.
- **A test the CI plays and the gate does not (L499).** `cadence verify --gate` and `lead tour` read
  `.github/workflows/` and print `parité porte ↔ CI : la CI (<workflow>) joue « <command> », que porte.test et
  porte.build ne jouent pas`: a green gate says nothing about that test. An npm script on either side is unfolded through
  its package.json, whatever the shape of the call (L883): `npm run gate 2>&1 | tail -40`, `npm run -s gate`, `npm --prefix app
  run gate`, `bash -c "npm run gate"`; `--workspace` or `--filter` stays unfolded.
  Files named to `vitest run` or `jest` are covered by a gate that plays the whole suite from the same directory (L1327, L1377). A gate that may leave part of it out (`--exclude`, `--shard`,
  `--changed`, `-t`, a file filter, also passed after `npm test --`) covers none, and neither is another `--config`; only options that remove nothing are ignored, in any
  of their spellings (`--coverage`, `--reporter`, `--maxWorkers`, `--testTimeout`, `--retry`, `--no-file-parallelism`, `--watch=false`, …).
- **Where it is played.** In a throwaway copy of the sha, even when the main tree is clean at it (L1008: a commit of the lead
  during the gate no longer makes it « non probant »), whose dependencies come from `worktreeDeps` (default: every
  `node_modules` and `.venv`), plus the ignored files named by `worktreeFiles`; `verify.inPlace: true` plays it in the main tree
  ([deliver](deliver.md#verify---gate-replay-the-projects-gate-at-a-sha-l348)). With `porte.gate.host` the gate runs by
  ssh on another machine; no gate waits for a gate slot (L768): [remote gate](remote-gate.md).
- **A memory cap (L1056).** Each gate command, and the replay alone of a red test, plays in a systemd user scope capped at
  `run.memoryMax` (default min(8G, 50 % of the memory), no swap). A command over it is killed, the gate is red whatever the
  replay and says « plafond mémoire atteint »; without systemd (macOS, systemd < 253) it says the cap is not applied ([config](config.md#memory-cap-of-runs-and-gates-runmemorymax)).
- **An unstable machine clock is named (L1127).** On 10-12, under WSL2, the wall clock of a machine jumped by 2.4 s about every
  30 s: a timer test went red with no fault in the code, and the gate said nothing of the clock. From its preparation to its
  end, the gate (`verify --gate`, `--tests` included, and `cadence run`) compares the wall clock with the monotone clock, every
  100 ms in a thread of its own. A jump of 200 ms or more is said before the next command (each part of a gate in parts, each replay), once, then next to every red, one
  that is green alone at the replay included: `verify --gate 6b0d9aa : horloge de la machine instable : l'heure murale a
  sauté 2 fois (+2,4 s, +2,4 s) par rapport à l'horloge monotone depuis le début de la porte — …`. The verdict does not
  change: a jump does not prove that the red comes from it. A clock that could not be watched is said next to a red
  (« horloge de la machine non surveillée (…) »). A green gate with no jump says nothing. On a host, the host's clock is
  the one watched ([remote gate](remote-gate.md#the-clock-of-the-host-l1127)).
- **A test that reads the plan (L450).** `porte.gate.readsPlan` tells the pre-push that a commit of the plan alone can
  change what the gate says: such a commit is not crossed.
