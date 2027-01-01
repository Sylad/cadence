[← cadence](../README.md)

# deliver

A delivery is done when its checks pass, not when a tool says "success".

```yaml
# cadence.yaml, at the repository root
deliver:
  ci: github              # github | none | { command: "…" }   (default: none)
  ciTimeout: 1800         # seconds
  deploy:                 # sh commands, in order, at the repo root
    - ./scripts/deploy.sh "$CADENCE_SHORT"
  verify:                 # at least one; each retried every verifyInterval until it passes (L1072)
    - url: https://app.example.com/api/health
      status: 200         # default 200
    - url: https://app.example.com/version.txt
      contains: "${SHORT}"
    - command: kubectl rollout status deploy/app --timeout=60s
    - command: ./scripts/image.sh "$CADENCE_SHORT"
      failsOn: "attendu sha-"   # optional: this output fails the try even on exit 0 (L1072)
    - command: cadence vitesse   # page speed in a real Chrome, within budget (docs/vitesse.md)
  verifyTimeout: 300      # seconds for all the checks, retries included
  verifyInterval: 10      # seconds between two tries of a check (default 10)
  verifyAttempts: 30      # at most this many tries per check (default: as many as verifyTimeout allows)
  deployTimeout: 1800     # seconds, per deploy command
```

A public title (`public:`) longer than the site's Plan page accepts fails its build. Declare the limit
in `cadence.yaml` and it is caught before the push:

```yaml
news:
  publicTitleMax: 80      # characters; without the key, `raf check` warns at 80 in a project that has a news directory
```

`raf check` also warns (`⚠`, not an error: exit code 0 if nothing else is wrong) about every visible lot, dropped ones excepted, that has no public title: the site would show its technical title (a done lot cited by a News entry is spared: the site reuses that entry's title). Fix it with `raf public <id> "…"`. In a plan where a visible lot already has a public title, `raf add --visible` without `--public` and `raf visible <id> on` for a lot without a public title are refused right away (L1390), so the missing title does not wait for the delivery gate. On a plan kept by another tool (read-only), the warning only applies if `plan.fields` maps a `public` field, or if some lot already carries a literal `public:` key (a field left out is read under its own name): without either there is no public title to set, so it would come back at every session.

With the key, `raf public`, `raf add --public`, `raf done` (on a lot whose public title is too long) and
`cadence news new` (its title) refuse above it; without it, only `raf check` warns.

```sh
cadence deliver --dry-run    # preconditions, then the resolved steps; nothing runs
cadence deliver              # 0 delivered and verified · 1 a step failed · 2 refused before acting
```

- **Preconditions**: no modified tracked file; `HEAD` is on a remote branch (the
  CI can only build what was pushed); no other delivery running (a lock whose
  process died is removed with a warning); with `ci: github`, `gh` installed and
  logged in.
- **Red delivery log** (L282): a failure after the lock is taken appends one line to
  `<git common dir>/cadence/deliveries-failed.log`: `day sha [class] [bloc name] reason ⏎ line ⏎ line` (`[bloc name]` only for a `--block` delivery, L469).
  The class says where it broke: `refus` (the project script exited with code 2 — the
  convention of `deliver` itself for « refused before acting »), `ci`, `deploiement`
  (the project script with any other code, a deploy command, an unusable
  `CADENCE_DEPLOYED_FILE`) or `verification`. The reason is the first line of the failure
  message, followed by the **last 5 non-empty lines** (200 characters each, ANSI sequences
  removed) of the output of the command that failed: the project script, the CI command, the
  deploy command or the check command. A GitHub CI run or an URL check has no output of its
  own, so no line follows. cadence now relays the output of those commands through itself
  (same bytes on its own stdout and stderr, but the command no longer sees a terminal there,
  so it may drop colours or progress bars). A line rewritten with `\r` (a progress bar that
  did not drop) keeps only its last non-empty frame, not 5 frames of the bar. **Probable
  secrets are masked** (`***`) in the reason and in those lines before the file is written:
  known token shapes (GitHub, GitLab, npm, Slack, AWS key id, `sk-…`), `Bearer`/`Basic`
  values, `user:password@` in a URL, and any `NAME=value` (shell variable or URL query
  parameter) whose name has a word such as token, secret, password, key, auth, signature, or
  ends with one of token, secret, password, pwd, key, credential, signature (`APIKEY`,
  `ACCESSTOKEN`, `GITHUBTOKEN`, `MYSQLPWD`) (L294). The 8192 characters kept are the END of the
  output (`OUTPUT_KEPT`, `src/deliver/deliver.ts`), so the bound cannot cut the end of a value; it can cut
  its beginning (the name and the opening quote gone), and that case is **not handled** — the log
  stays local. A quoted value never closed is not treated either (L294 tried, and each fix opened a
  new leak): only closed values and unquoted values are matched.
  This is a list of likely patterns, not a guarantee: a secret of another shape printed by a
  command can still land in the log, which stays local (`<git common dir>/cadence/`). `cadence perf` reads classes and projects from it
  ([perf](perf.md#delivery-quality-and-the-tour-header-l227)); a line written before L282
  has no `[class]`: it is read by its wording (the one `deliver` writes itself, see
  [perf](perf.md#delivery-quality-and-the-tour-header-l227)) and counts as « non classée » only when the wording is not recognised. The file is never rewritten.
- Every command is killed when it exceeds its budget (CI, `deployTimeout`, what is
  left of `verifyTimeout`, see [below](#a-host-that-builds-the-pushed-head-a-plan-only-head-counts-as-the-sha-l1201) for the time spent on a pushed head) and reported as "délai dépassé". Killed means the
  whole tree, followed while the command runs: every 200 ms cadence lists the
  command's descendants and remembers each process it has seen with its start
  time, so a process whose parent exits (re-parented to init — a background
  child of a script, `sh`'s fork for each command) stays known. To kill, cadence
  takes every remembered process still alive with the same start time (never a
  recycled pid) plus all its current descendants, stops each one first
  (`SIGSTOP`, the tree is re-read until nothing new appears), then kills them
  (`SIGKILL`). This happens on a delay overrun, and at once when cadence
  receives `SIGTERM`. On Ctrl-C or a hangup the tree has already received the
  signal from the terminal: cadence gives the whole followed set, not just the
  command, up to 2 seconds to finish (a script's `trap`, git removing its
  `index.lock`), carries on the moment none of it is alive, and kills what is
  left after the 2 seconds, a background child that ignores Ctrl-C included. If
  the command was never listed (process list unreadable from the start), the
  grace lasts as long as the command itself is alive, and what remains after
  2 seconds is killed through the same fallback (the command itself only). The
  same fallback applies when the process list fails while the command runs and
  is still failing when the kill comes (the last listing is not trusted after
  1 second): only the command is killed, its descendants survive, and cadence
  says so once on stderr.
  The 2 seconds are a constant of the real dependencies (`realDeps`, the `graceMs`
  argument), injectable so that the tests measure the kill, not the load of the machine.
  A Ctrl-C goes to the whole foreground group, so the command can die and its
  exit be processed before the signal addressed to cadence: while followed
  processes are still alive after the command exits, or the command itself died
  of a termination signal (SIGINT, SIGTERM, SIGHUP, or exited 128 plus one of
  them: a `curl` killed by the Ctrl-C), cadence waits up to
  2 seconds more (`SIGNAL_PENDING_MS`, the `pendingMs` argument) for that signal,
  and plays the grace above if it comes. Without it a background child that
  ignores Ctrl-C would survive, and a second Ctrl-C would kill cadence without
  releasing the lock. A command that leaves a daemon behind, or that exits 130
  without any signal coming, therefore returns up to 2 seconds later. The termination listener is installed before
  the command is spawned, so a Ctrl-C received while cadence first reads the
  process list is handled too, not killed by the default action.
  A delay overrun and `SIGTERM` give no grace: a script's own `trap` does not
  get to finish there. The lock is held until the followed set is empty: when
  cadence dies of the signal it dies after the tree, and its stale lock, which
  the next delivery removes, leaves nothing of the first delivery running.
  What can still outlive cadence and run concurrently with the next delivery:
  a process that leaves the tree before cadence first sees it (a daemon's
  double fork, `setsid`, `nohup … &` from a shell that exits, all within less
  than 200 ms), a process of another user that cadence may not signal (`sudo`),
  a background process still running when the command returns normally (cadence
  waits up to 2 seconds for a signal on its way, see above, then carries on
  without killing it), and everything if cadence itself is killed
  with `SIGKILL` (`kill -9`, the OOM killer).
  Where the process list cannot be read (no `/proc` and `ps` failing), cadence
  can only kill the root command (`sh`): it leads no group of its own, since it
  is deliberately kept in cadence's group, so its descendants are not killed and
  survive it. A list that fails for more than a second is no longer
  trusted (a followed pid may have been recycled): nothing is signalled from it.
  cadence says so once on stderr when the list is unavailable.
- Commands run in cadence's own process group and session, attached to the
  terminal: `ssh`, `sudo` or `pinentry` can prompt on `/dev/tty`, and Ctrl-C or
  closing the terminal stops the running command together with cadence (within
  the limits above).
- **CI** `github`: polls `gh run list --commit <sha>` every 15 s; when that
  filter returns no run (it did for green runs, L1028), reads the last 100 runs
  of the delivered branch (of the repository for a sha that is not the head)
  and keeps those whose `headSha` is the sha. Runs finished before deliver
  started count. No run after 5 minutes is a failure (you probably pushed another commit than the one you
  deliver); every run must end `success`, `skipped` or `neutral`. `gh` errors
  are retried, and reported with their cause after 5 minutes.
- **CI not waited for on a plan-only sha** (L516): with `ci: github` or a CI command (no `deliver.script`, which
  carries its own CI), when the previous delivery (`deliveries.log`) is an ancestor of the sha and **every** commit of
  `previous..sha` only touches the plan (the same test as `raf check`, `isPlanOnly`), nothing is waited for: no
  `gh run list`, no CI command. The output says `→ CI : non attendue (aucun fichier hors plan depuis <previous sha>)`
  and the deploy and the checks run as usual. One commit that touches anything else (source, tests, docs,
  `cadence.yaml` outside its `plan` key) is enough to wait for the CI as before; so is any case where this cannot be
  proved: no previous delivery, a previous delivery outside the history of the sha or equal to it, no plan loaded, an
  unreadable or empty range. `--dry-run` announces it with the same words on its CI line (`CI : non attendue (…)`).
- **A sha with no CI run, a pushed descendant that has one: proposed, never taken** (L1071, L1078): GitHub only builds
  the tip of a push. When the delivered sha (`--sha`, or `HEAD`) is not itself the tip of a remote branch and has no run,
  cadence looks right away, before any wait, for a pushed descendant (a commit between the sha and a remote tip, the tip
  included) that has runs and that only plan-side commits separate from the sha (the plan file read from the
  configuration, `.cadence/raf.yaml` or the plan of another tool declared in `cadence.yaml` such as
  `gestion/taches.yaml`; `.cadence/**` such as the request register; the files the plan regenerates: `isPlanSideOnly`,
  as in the pre-push hook). When there is one, the delivery stops before anything runs (exit 2, no 5-minute wait) and
  says so in one line with the exact command:
  `deliver : <sha> n'a aucun run CI ; son descendant poussé <d> (origin/main) en a, et les N commit(s) au-dessus ne
  touchent que le plan (…) : rien n'est livré, pour livrer ce descendant : cadence deliver --sha <full d> …` (`--dry-run`,
  `--block` and the script arguments after `--` are kept). The descendant is never delivered unless you run that command.
  A descendant above a commit that touches anything else is never proposed: if only such a tip has runs, the delivery
  refuses (exit 2) naming that commit, its subject and its files. It applies to `ci: github` and to `deliver.script` with
  an authenticated `gh`. Nothing changes when the sha has runs, when no descendant has a run yet (the usual wait
  decides), or when `gh` fails. `gh` is asked nearest descendant first (at most 10), and stops at the first with runs.
  `--dry-run --sha <sha>` takes the same decision. Before L1078 the tip was delivered in place of the sha.
- **Timestamps and step journal** (L516): every step line of the output (`→ script`, `→ CI`, `→ déploiement i/n`,
  `→ vérification i/n`, `✓ livré`) starts with the UTC time `HH:MM:SS`, and `✓ livré` ends with `en N s`, the time
  since the lock was taken. The failure messages, the exit codes, `deliveries.log` (`day sha`, plus an optional block name, [below](#delivered--finished-delivered-plandeliveredstate-and-blocks-l469)) and
  `deliveries-failed.log` are unchanged. Each step played (the CI wait, each deploy command, each check) also appends
  one JSON line to `<git common dir>/cadence/deliveries-steps.log`, append-only, with the keys `lots` (lots cited since
  the previous delivery, `[]` if none), `sha`, `projet`, `etape` (`ci`, `deploiement i/n`, `verification i/n`), `debut`
  and `fin` (ISO 8601 UTC), `duree_s` (seconds, rounded) and `resultat` (`ok` or `echec`), plus `essais` (tries played) on
  a `verification i/n` line (L1072/t1). A failing step writes its
  `echec` line before `deliver` exits 1; steps not played write nothing (no `ci` line when the CI is not waited for or
  `ci: none`). The project script (`deliver.script`) is not a step of this journal. `--dry-run` writes nothing. A write
  error only prints a warning (`deliver : journal des étapes non écrit : <cause>`): the delivery and its code stand.
- Commands get `CADENCE_SHA`, `CADENCE_SHORT` (7 characters) and `CADENCE_BRANCH` (a `deliver.script` also gets `CADENCE_DEPLOYED_FILE`, see below);
  `${SHA}` and `${SHORT}` are replaced in `url` and `contains`.
- On success the lots cited by the commits since the previous delivery are
  listed, so you can `raf done` those whose effect you have seen. With a
  read-only plan, only the lots that were in progress when the delivery started
  are listed: an id quoted in a message for context (a finished lot, a
  reservation number that looks like one) is not a delivered lot. Plan upkeep
  commits (see "Plan upkeep needs no lot") are skipped in that list: they cite
  lots without delivering anything.
- With [`docs.articles`](news.md#an-article-elsewhere-that-follows-the-delivery), a green delivery of lots with a
  public title also opens the lot `Article <project> à rafraîchir` in the plan (committed, with the files `plan.onWrite` produces, L388, L420).

## A host that builds the pushed head: a plan-only head counts as the sha (L1201)

With `ci: none` and neither `deploy` nor `script`, the host (Cloudflare Pages) builds the pushed head of the production branch.
With a plan commit pushed above the lot, the site serves the head, never the lot's sha: `cadence deliver --sha <lot>` used to
look for the lot's version until `verifyTimeout`, then fail. The version of the pushed head is now accepted too, when **every**
commit between the sha and that head only touches the plan (`isPlanSideOnly`, the files decide, never the subject). It is said
before the checks (and by `--dry-run`), then on the green line:

```text
  tête poussée 7080faa (origin/main), 1 commit de plan seul au-dessus de f95b791 : sa version est acceptée aussi
✓ livré et vérifié : f95b791 en 41 s — vérification 1/1 passée avec le sha de la tête poussée 7080faa (origin/main), plan seul au-dessus de f95b791
```

- Each try checks the head first, then the sha: `${SHA}` / `${SHORT}` of a `url` check, `CADENCE_SHA` / `CADENCE_SHORT` of a
  `command` check, which can therefore run twice per try (a command that ignores them passes with the head's sha: the green line
  says which sha it was given, not that it read it). A `url` check that cites neither variable runs once.
- The head and the sha each get the whole time limit of the try. The time spent on a head that did not pass is added back to
  `verifyTimeout`, at most `verifyTimeout` in all: the checks last at most twice as long, and the failure gives the real duration.
- The head is read again at each try, from the tracked upstream as last fetched or pushed (no network): a plan commit pushed
  during the wait is accepted, a commit that touches anything else ends the acceptance, and the failure names
  it: `la tête poussée 7080faa (origin/main) n'est pas acceptée : 7080faa « feat(L142): suite » n'est pas un commit de plan seul`.
  A merge commit or an empty one counts as anything else.
- Nothing changes with a CI, `deploy` or `script`, without a plan, or when the current branch does not track the production
  branch (same rule as « Which sha is expected » below). The delivery log keeps the sha you asked for.
- With an accepted head, a failure names both versions looked for. `cadence deliver --constat` and `cadence verify --sha` follow the same rule.

Tested by `test/deliver-tete-plan-seul-l1201.test.ts`.

## A check is retried until it passes, and its exit code is the verdict (L1072)

Each check of `deliver.verify` is tried, and while it fails it is tried again, until it passes or its bound is reached:
`verifyInterval` seconds between two tries (10 by default), `verifyAttempts` tries at most per check (no count by default),
and `verifyTimeout` seconds for all the checks together (300 by default). Every failed try that is followed by another
prints one line, `essai 2 en échec : <cause> — nouvel essai dans 10 s`. A bound reached fails the delivery (exit 1, class
`verification`): `vérification en échec après 300 s : <check> — <cause>`, or `après 3 essais` when the count ran out first.
`--dry-run` prints the rule: `Vérifications (réessayées toutes les 10 s pendant 300 s, 3 essais au plus)`. `cadence verify
--retry` uses the same interval and count (its own `--retry` duration replaces `verifyTimeout`).

**A check that passed only after a failed try is said on the green line (L1072/t1).** The last try is the verdict: the
delivery stays green, but its last line names each check that needed more than one try and the cause of its first
failure, `✓ livré et vérifié au 2e essai de la vérification 1/4 : code 1 — 6b0d9aa en 41 s` (several such checks are
joined with ` ; `; with a sha declared or moved by the script: `✓ livré : … en 41 s — vérifié au 2e essai …`). The step
journal (`deliveries-steps.log`, « Timestamps and step journal » above) keeps `essais`, the number of tries, on every `verification
i/n` line, green or red. A delivery whose checks all passed on their first try prints the same line as before.

What happened on 04-12: the retry was already there. `finance-tracker/scripts/verify-rollout.sh` exits 1 when the image
declared by the Deployment (`.spec.template`, its line 16) is not the one expected; check 1/4 took 11 s, a failed try
(exit 1), 10 s of wait, then a try that passed. The delivery was right to be green, but `✓ livré et vérifié` alone hid
the failed try, which only showed in the lines above it. The green line now says it.

**The exit code of a `command` check is its verdict.** cadence does not read meaning into what a check prints: a script
that prints a mismatch (`api sur sha-old, attendu sha-new`) and exits 0 has a defect, and cadence has no generic way to
know that line means failure; it would end `livré et vérifié`. That is a distinct case from 04-12, fixed in one of two ways:

- **Best: the script exits non-zero** when what it sees is not what it expects (`[ "$seen" = "$want" ] || exit 1`).
  The check is then retried like any other, and the delivery is red if the mismatch lasts.
- **Without touching the script: declare its failure pattern**, `failsOn: "<regular expression>"` on the check
  (JavaScript syntax, case-sensitive, matched line by line on stdout and stderr, ANSI colours removed). A try whose
  output matches fails even with exit code 0, and is retried. The reason names the pattern and the first matching
  line: `code 0, mais la sortie contient le motif d'échec attendu sha- : « api sur sha-old, attendu sha-new »`. A
  non-zero exit still fails on its own. `failsOn` exists only on `command` checks (an `url` check has `status` and
  `contains`); an invalid expression is refused when `cadence.yaml` is read. The output is read up to its last 1 MiB.
  With `failsOn`, `cadence verify` and `session start` read the check's output through cadence (relayed unchanged by
  `verify`, muted by `session start`).

So no delivery ends `livré et vérifié` while a declared mismatch is in the output of its last try: a check passes only
when it exits 0 **and** its output does not match its `failsOn`.

## Delivered ≠ finished: `delivered:`, `plan.deliveredState` and blocks (L469)

A lot is **finished** (`done`, `raf done`) when its work is closed in the plan, and **delivered** when a green delivery contains its commits.
Two facts, two keys: the lot carries `delivered: { date, sha }` (the day of the delivery and the full sha of the green line written to
`deliveries.log`), and, with [`plan.deliveredState`](raf.md#detailed-states-planstates-l463), the state `livre` after `termine`.

```yaml
plan:
  states: { a_faire: todo, en_cours: doing, termine: done, livre: done }
  doneState: termine
  deliveredState: livre   # same checks as doneState: needs plan.states, a declared state whose base status is done
deliver:
  blocks:                 # optional: name → paths relative to the repository, for `cadence deliver --block <name>`
    api: [src/api]
    web: [src/web/]
```

**What a green delivery does** (`cadence deliver`, and the green line `cadence verify` writes after a red delivery, with the same message):
after the green line and the usual `livré : L1, L2 — raf done si l'effet est celui attendu` announcement, every lot that is
**finished**, named by a commit of the range *previous green line..delivered sha* (directly or by one of its sub-tasks `L1/t1`) and that has no
`delivered:` yet receives `delivered: { date: <today>, sha: <delivered sha> }`. The lots of a commit are read as the push guard reads them (L806,
« The lot of another project named in words » in the push guard below): those of its subject, never an id cited only in the body, after the
prefix of a `registre:` commit or past the opening ids of a `plan:` commit; a lot of another project (« lot du plan d'evatosorus ») is not the lot
of the same id here; a commit that touches only the plan side (plan, request register `.cadence/demandes/D-<n>.json`) delivers nothing, even when
it cites a lot. With `plan.deliveredState`, a lot in `doneState` (or in the
default done state when it has no `state:`) moves to it; a lot in another done state keeps its state. It prints
`lots marqués livrés : L1, L2 — delivered: <day> <sha7> (plan commité <sha7>)` and commits the plan, every archive file it changed
(`.cadence/archive/<year>.yaml`), the files `plan.onWrite` produces and the derived files git sees modified (`plan.files`, `plan.generated`,
after the `plan.regenerate` command, L868: see [raf.md](raf.md#regenerate-the-derived-files-planregenerate-l868)), so the tree stays clean.

- The plan is read again just before: a lot the project script closed during the delivery is seen and marked, and what the script committed is kept.
- A lot still `todo` or `doing` is never marked, even when cited by its sub-tasks (a [recurring lot](raf.md#recurring-lots-every-l1290) gets a note on its ended pass); a lot that already has `delivered:` is not delivered again.
- If `plan.transitions` forbids `doneState → deliveredState`, the lot is left as it is (neither `delivered:` nor state) and
  `deliver : L1 non marqué livré : transition termine → livre refusée par plan.transitions` goes to the error output; the delivery stays green.
- If the plan, an archive file to write or a derived file (`plan.files`, `plan.onWrite`, anything under `plan.generated`) was already modified or new
  before the marking, `delivered:` is written but not committed, and the line names those files:
  `plan déjà modifié avant la livraison, non commité : à commiter avec vos modifications (<files>) — git add -- … && git commit -m … -- …`,
  the command that commits the plan with its derived files (L868); a refused commit ends with the same command. When it commits, the line names the
  derived files that leave with the plan: `(plan commité <sha7> avec <files>)`.
- A write or commit error prints `deliver : lots livrés non marqués : <cause>`; the delivery already done stays green (exit code 0).
- A read-only plan (kept by another tool) is never written: only the lots in progress are announced, as before. `--dry-run`, a first delivery, or a previous delivery outside the history of the sha mark nothing.

**Closing after the delivery** (the usual flow: deliver, look at the effect, then `raf done`): the lot was still open when the delivery ran, so
`raf done L1` looks in `deliveries.log`, from the oldest line to the newest, for the **first** green line whose sha reaches (is, or descends from) a
commit of the lot that is not plan-only; the lot gets `delivered:` with that line's day and sha (and `deliveredState`, same rules) and the command adds
`L1 livré le <day> (<sha7>)`. A line without a valid day or sha, or whose sha the repository does not know, is skipped; when no line fits the lot stays
finished and not delivered, silently. `raf done` on a sub-task or on a read-only plan reads nothing. `raf show <id>` prints `livré : <day> <sha7>` for a delivered lot.

**Blocks** (`deliver.blocks`): a project that delivers in parts (an API, a web front) declares them as paths. Each path is normalised
(separators, a leading `./` and a trailing `/` removed) and refused when empty, absolute, outside the repository (`..`) or reduced to `.` (it would be the whole repository).
`cadence deliver --block api` plays the delivery as usual, and marks only the lots cited by a commit **of the range** that changes a file under one of the paths of `api`
(`src/api` holds `src/api/x.ts` but not `src/api2/x.ts`); a lot that touches only another block is marked by that block's delivery, and a commit that touches several blocks counts for each.
An unknown block, or `--block` with no `deliver.blocks`, is refused before any step (`deliver : --block api : bloc inconnu (déclarés : web, worker)`,
exit code 1). Without `--block`, `deliver.blocks` is ignored for the selection.

`deliveries.log` keeps one line per green delivery, `day sha`, with an **optional third field**, the block: `--block api` writes `day sha api`.
A line without block (an old line, a full delivery, `cadence verify`) counts for every block. A delivery of block `b` starts from the last green line that counts for `b`, so `--block api`
then `--block web` on the same sha each mark their lots. A full delivery after a block delivery starts from the oldest of the last lines that count for each declared block, so a `web` lot
that predates a `--block api` line is still seen (a lot that already has `delivered:` is never delivered twice). The guard of the lots not delivered, the announcement, the step journal,
the CI skip and `cadence verify` read the same line. Readers of the journal (`readDeliveries`, the panels, `perf`) read the first two fields and ignore the third.
With `deliver.blocks`, `raf done` applies the first-line rule block by block: for each block touched by a commit of the lot it keeps the first line that counts for that block and reaches such a commit,
and the oldest of those lines gives `delivered:`; a commit that touches no block is reached only by a line without block.

## A project with its own delivery script

A project that already delivers with its own script (CI wait, deploy, business
checks) plugs it in instead of rewriting it as `ci` / `deploy` / `verify`:

```yaml
deliver:
  script: ./scripts/ship.sh "$CADENCE_SHORT"   # replaces ci and deploy
  allowDirty: true                             # optional: a modified tree is reported, not refused
  deployTimeout: 3600                          # seconds, for the whole script
  verify: []                                   # optional here: the script's own checks count
```

```sh
cadence deliver -- api frontend --news docs/changelog/x.md -- map    # everything after the first « -- » goes to the script
cadence deliver --dry-run -- api                                      # shows the full command, runs nothing
cadence deliver --sha 6b0d9aa -- api                                  # an earlier pushed commit instead of HEAD
```

`--sha` (any mode) delivers a pushed commit other than `HEAD` — for a CI that
builds each service only on the commit that touched it. To deliver an earlier commit while `HEAD` holds work that must not ship, push that sha alone first (`git push origin <sha>:main`), then `cadence deliver --dry-run --sha <sha>` and `cadence deliver --sha <sha>`: with `ci: github` the wait is for the run of that exact sha, and GitHub only builds the tip of a push (L334, the `deliver` skill says so). The push goes to the branch delivered (`main` here); skip it when the sha is already on a remote branch, and when it is refused as non-fast-forward never force it (that would rewind the remote branch): the sha is not deliverable that way, stop and ask. `allowDirty` suits a
working tree shared by several sessions when the delivery starts from a pushed
sha and never from local files; without it a modified tree is refused. `--sha`
itself never reads the working tree: a tracked file modified outside the delivered
sha (the plan after `raf done`, say) neither refuses nor is reported, with or
without `allowDirty`.

**The lots under the sha (L474).** `--sha` also refuses a sha whose history carries work commits of a lot of the
plan that is neither done nor ready — a commit cited « L49 » that sits above commits of L50 and L51 delivers them too (30-10: `09217b0` « L49 alone »
shipped two lots nobody had reviewed). The interval checked runs from the last delivery of the journal (when it is in the history of `<sha>`) up to
`<sha>`; with no such delivery, the whole history, the plan's adoption day and the plan-only, acknowledged and release commits left out as everywhere; a plan-side commit in the sense of the
pre-push hook (L784: its files are the plan, `.cadence/` such as the request register, the outputs of `plan.onWrite` or the paths of `plan.generated`, L974) is not work of the lot it cites either
(L805: on 22-11 « plan(L269): … », plan + request, held back the delivery of L262), nor a commit « after the review » of a reviewed lot. A lot passes
when it is `done` or dropped, or **ready**: its code review verdict is compliant and covers all its commits (a verdict starting with `non conforme` / `not compliant` keeps the lot back, state `relu non conforme`). A lot to do or in progress, not reviewed or reviewed before later commits, holds the sha back; the
refusal (exit 2, before anything runs) names each such lot with its state. `--dry-run` prints every lot of the interval with its state (`terminé`, `prêt`,
`abandonné`, `en cours, non relu`, `à faire, non relu`, `en cours, relu avant N commit(s)`, `en cours, relu non conforme`) after the same refusal checks, and refuses the same way when one blocks. A plain `cadence deliver` (HEAD) does not run this check; a commit that cites a lot the plan does not know (archived, unknown) makes no lot.

**A read-only plan (L747).** A plan kept by another tool (`plan.fields` in `cadence.yaml`) has no review field and only calls a lot done once it is
delivered, so none of its lots can be « ready ». There, an open lot (to do or in progress) with no review is not held back: its commits under `<sha>`
deliver it, state `en cours, plan en lecture seule sans revue : livré avec ses commits`, and the delivery prints « Plan en lecture seule, sans champ
de revue : <lots> livré(s) avec leurs commits sous <sha>, relecture non vérifiée par cadence ». Lots whose commits are only above `<sha>` are not named.
A native plan keeps the full guard above (16-11, maritime E-A2: delivered by the project script, then `deliver --constat`).

**While a wave ran** (until 3.0.0), `cadence orchestrate` held the repository and `--sha` had its own guard (L277); both left with the waves
(L853). Push the sha alone first (`git push origin <sha>:main`).

**What is logged as delivered.** cadence no longer guesses which commit a project script deployed. Before running `deliver.script` it creates an
empty file and hands its path to the script in `CADENCE_DEPLOYED_FILE` (next to `CADENCE_SHA`, `CADENCE_SHORT`, `CADENCE_BRANCH`). A script
that deploys a commit other than `CADENCE_SHA` (it committed a `--news` timestamp itself, say) writes that sha into the file. After the script:

- the file holds a hexadecimal sha (7 to 40 characters) that resolves to a commit: that is the sha logged, and `✓ livré :` names it (« sha déclaré par le script ») — it wins over
  HEAD;
- the file holds anything else (not a commit, several lines, `HEAD` or a branch name — a revision would be resolved after the script, possibly at another lot's commit, so only a sha is accepted): the delivery fails with a message that says so, nothing is logged;
- the file is empty: a script that committed and pushed during the delivery has delivered the new
  HEAD, which is logged (« head moved by the script »).

cadence keeps what the script usually lacks: the preconditions (clean tree, pushed
`HEAD`), the lock (never two deliveries at once), the delivery log and the lots
delivered. Arguments are quoted for `sh`, so spaces and quotes reach the script
intact. If the script commits and pushes during the delivery (stamping a
changelog entry, say), the new `HEAD` is the sha recorded as delivered; to be exact
about it, the script declares it in `CADENCE_DEPLOYED_FILE` (above). Exit code
0 of the script means delivered; `verify` checks, if any, run after it.

## A delivery observed: `--constat` and `deliver.deployed` (L718)

The journal only knows the deliveries `cadence deliver` made. When the code of a sha reached production another way
(the project's script run by hand, a GitOps pipeline), the tour and the HUD's « Dernière livraison par projet » panel
kept counting its lots as « clos non livrés », and a red delivery stayed « rouge ». On 13-11 a project showed 23 closed
lots not delivered while production already carried all of them: the lead launched an empty delivery, which failed,
and asked the human a question for nothing. `--constat` records the fact instead of redeploying:

```sh
cadence deliver --constat 6b0d9aa            # this pushed sha is what runs in production: log it, deploy nothing
cadence deliver --constat                    # the sha comes from deliver.deployed
cadence deliver --constat 6b0d9aa --dry-run  # what would be logged, nothing written
cadence deliver --constat 6b0d9aa --block api
```

```yaml
deliver:
  script: ./scripts/ship.sh
  deployed: ./scripts/sha-en-prod.sh   # optional: prints the sha actually deployed (its last non-empty line)
```

What is checked before a line is written, in this order (nothing is written when one fails, and no red line either: a
constat that cannot be made is not a delivery):

- the sha: the argument (or `--sha`, not both), otherwise the last line of `deliver.deployed`; neither is refused (exit 2);
- `--block`, when given, names a block of `deliver.blocks`; an unknown block is refused (exit 2);
- `deliver.deployed`, when declared, is run (2 minutes at most): it fails, prints nothing, prints something that is not
  a hexadecimal sha of the repository (`HEAD`, a branch, an unknown sha), or names another sha than the one given — exit 1;
- the sha is pushed (on a remote branch), no delivery is running (live lock), and it is not older than the last green
  delivery (an ancestor of it: already covered, exit 2); the same sha as the last green delivery, with no red one after
  it, writes nothing (exit 0);
- `deliver.verify`, when declared, runs once with `CADENCE_SHA` set to the sha observed (first to the pushed head's when only plan commits
  separate them on a host that builds it, [L1201](#a-host-that-builds-the-pushed-head-a-plan-only-head-counts-as-the-sha-l1201)); a red check is exit 1.

Then one `day sha [block]` line joins `deliveries.log`, exactly like a green delivery: the lots cited since the
previous delivery (with `--block`, the previous line that counts for that block, and only its lots) are announced and
marked `delivered:` in the plan (and the plan committed, as after a delivery), the article to refresh is opened,
and the HUD panel reads the project as `verte` — its green journal is now newer than the red one, and the
day of the last green covers every lot closed until today. With neither `deliver.deployed` nor `deliver.verify`, the
line rests on the lead's word, and stderr says so. `--constat` runs no CI, no deploy command and no script; it is
never held by a lock, since it deploys nothing. Tested by `test/deliver-constat-l718.test.ts`.

On a read-only plan, a constat names only the lots that were already in progress in the plan **as it was at the
observed sha** (and still are at the head), not those of the head alone (L765): the sha is often older than the head,
and a lot started after it, merely named in passing by an earlier commit, has no commit under it. The plan missing or
unreadable at that sha names no lot. Tested by `test/deliver-constat-lot-apres-sha-l765.test.ts`.

## verify: replay the effect checks, outside a delivery

A green delivery says the effect was right *then*. `cadence verify` replays the
`deliver.verify` checks of `cadence.yaml` at any time — no CI, no deploy, no lock.
It writes nothing, with one exception (below): a green verify at the sha of the last
red delivery.

```sh
cadence verify                # one pass, one line per check, then a one-line summary
cadence verify --retry 60     # retry each failing check for up to 60 s (deliver's 300 s is not applied)
cadence verify --sha 6b0d9aa  # the sha that replaces ${SHA} / ${SHORT} (default: see below)
```

```
✓ GET https://ol.example/api/health → 200
✗ GET https://ol.example/api/lineup → 200, contient « "starters" » — « "starters" » absent de la réponse
verify : 1 effet rouge sur 2 vérifications
```

**A green verify clears a red delivery of the same sha** (L435). When every check is
green and the sha verified is the one of the *last* line of `deliveries-failed.log`
(a `[verification]` delivery that failed on an outage, say, while the effect is there), `verify` appends
`day sha` (`day sha block` when the red delivery was a `--block` one: only that block is announced and marked, L469) to `deliveries.log` and prints `verify : <sha> avait une livraison rouge,
l'effet est vert — inscrit au journal des livraisons`; the `cadence-hud` panel, which
shows the red line until `deliveries.log` is newer than `deliveries-failed.log`, drops
it without delivering again. That line **is** a delivery: as after `cadence deliver`, the
lots cited by the commits since the previous green delivery are announced (`livré : L… — raf
done …`) and the « Article <project> à rafraîchir » lot is opened when one has a public title
(`docs.articles`, L144) — the next delivery starts from this line, so the lots in between are
said here or never. Nothing is written when a check is red, when the last red
delivery is another sha's (writing would hide it), when it is not of class `[verification]`
(a red `[ci]`, `[refus]` or `[deploiement]` stays: checks do not always read the sha, so a green
verify proves nothing about a commit that was never built or deployed), when there is no red delivery, or when
`deliveries.log` was already modified after `deliveries-failed.log`. `deliveries-failed.log`
is never rewritten, so `cadence perf` still counts the red delivery and now also the green one.
One limit: the red line keeps the sha the delivery *started* from, so the green line written by
`verify` is that sha too, even when a green `deliver` would have written the sha its script
declared (`CADENCE_DEPLOYED_FILE`) or the head it moved to — that sha is not kept anywhere once the
delivery is red; deliver again when the journal must name it.

Exit code: **0** every check green · **1** at least one red effect · **2** nothing
to verify or invalid configuration.

**Which sha is expected.** By default `${SHA}` / `${SHORT}` is the last recorded
delivery (else `HEAD`). One case differs: a project with `ci: none` (the default) and
**neither** deploy commands (`deliver.deploy`) nor a delivery script — a host that
builds every push, like Cloudflare Pages — delivers by pushing, and every push counts,
plan-maintenance commits included. The expected sha is then the head of the tracked
upstream branch (`origin/<branch>`, as last fetched — `verify` does no network git),
**provided that upstream is the remote's production branch**: read without network from
`refs/remotes/origin/HEAD` (set by `git clone` or `git remote set-head origin <branch>`);
when that reference does not exist locally (repository created with `git init` + push),
`main` then `master` are taken as the production branch. A work branch pushed with `-u`
is not published by such a host, so it keeps the default rule. A project with `ci: github`
or a `ci.command` and no deploy also keeps the last delivery. When local `HEAD` is ahead
of the upstream, the report says so first — `2 commit(s) non poussé(s) — l'effet vérifié
est celui de origin/main` — so a red there reads "waiting for a push", not "broken
effect". `session start` uses the same rule. `--sha` always wins; on such a host,
the version of a pushed head that only plan commits separate from that sha is accepted too (L1201).

Time limits differ from deliver's. `verify` runs all the checks **in parallel**,
each try with the whole 120 s limit, once for the head and once for the sha when both are looked for (L1201) (a `url` request gives up after 20 s; a slow
check is killed at its limit, "délai dépassé", and takes nothing from the others); results are printed in the order
of `cadence.yaml`. Retries repeat every `verifyInterval` (10 s by default, at most `verifyAttempts` tries) up to `--retry`
seconds for each check on its own, so a run lasts at most `--retry` + 120 s, twice that when a pushed head is looked for in vain (L1201).
deliver, by contrast, runs its checks one after the other, retries each until
`verifyTimeout` (300 s by default) is spent, and stops at the first check that
never turns green. The check code is deliver's own (`url` / `status` /
`contains` / `command`, same messages). A project with
a delivery script (`deliver.script`) and no `verify` declares no effect checks —
`verify` says so and exits 2 (its script's own checks stay its business); add
`deliver.verify` to replay some.

Each `command` check of `verify` (and of `session start`) runs in a process group
of its own, detached from the terminal (no `/dev/tty`: a check must not prompt).
At its time limit the whole group is killed, so no child survives it; Ctrl-C,
`SIGTERM` or a closed terminal is passed on to the running checks before cadence
exits. The relay is armed **before** the check is spawned (L579): a signal received
while the check is still starting is passed on too. Armed after the spawn, a signal
landing between the fork and the registration (the check already running, cadence
still waiting for its turn on the CPU) killed cadence by the signal's default action
and left the check running, orphaned: 16 times out of 200 under 64 busy loops, never
on an idle machine. As the checks run together, the output of their commands may interleave;
the result lines come after it, in order.

Make `verify` count: a health endpoint stays green while the data is wrong (a
lineup served empty for 38 h behind a green `/api/health`). Add a check on the
content that matters, e.g. `url: …/api/lineup` with `contains: '"starters"'`.

`cadence session start` runs the same checks in parallel (one try each, command
output muted), each with a 10 s limit, so the whole step takes about 10 s at worst;
it is not deliver's `verifyTimeout`, and there is no retry. It adds an
**"Effets en production"** section to the morning report: a single `✓` line when
everything is green, the red effects and the summary otherwise. It is a fact like
the others: it never changes the exit code, and an unreachable network shows up
as red lines ("erreur réseau") without blocking the session. No section for a
project without `deliver.verify`.

## verify --gate: replay the project's gate at a sha (L348)

`cadence verify` above replays the *effect* of a delivery. `cadence verify --gate --sha <sha>`
replays the *gate* of the project, `porte.build` then `porte.test` of `cadence.yaml`
(the tests read what the build produces; [porte](porte.md)), at one commit, for the
lead's re-verification (« the lead re-verifies itself », skill `lead`). It never touches the shared
tree while it holds uncommitted work: it then replays in a throwaway copy.

```sh
cadence verify --gate --sha 6b0d9aa                  # in the project
cadence verify --gate --sha 6b0d9aa --project app    # from the parent folder, the project `app` (its own git repository)
```

**The gate of the sha, not of the tree (L928).** The gate, `verify:` and `run.memoryMax` are read from the `cadence.yaml` **committed at the sha**
(`git show <sha>:cadence.yaml`), not from the file of the current tree: on 27-11 the gate of HEAD called `scripts/ci-skipped_test.sh`, absent at the
older sha being verified, and `verify --gate` was red with « not found » (the workaround was `git checkout --detach <sha>`). When that file differs
from the tree's (later commit, uncommitted change), the output says so first: `verify --gate 3db3f71 : porte lue dans le cadence.yaml de 3db3f71,
qui diffère de celui de l'arbre courant`. A sha that has no `cadence.yaml` yet is played with the tree's file, said too (`… : cadence.yaml absent de
3db3f71 — porte lue dans l'arbre courant (/path/app/cadence.yaml)`). `--config <file>` still names a file read as it is. The CI parity line (L499)
still reads the workflows of the tree.

**Where the gate runs (L389, L1008).** The line of the output that starts `verify --gate <sha> :` says it (the first one, unless a `parité porte ↔ CI` line (L499) comes before it). Since L1008 the gate runs in a **throwaway copy of the sha by default, even when the main tree is clean at it** (`--sha` equal to `HEAD`): until then it ran in the main tree, and a plan commit, a cherry-pick or a `raf` of another plan landing there while it ran turned the verdict into « non probant » (exit 2, the gate to replay). The copy does not see the main tree move: the verdict stays the sha's, green or red, and is recorded. The first line then says why the copy (`… porte jouée dans une copie jetable /tmp/cadence-verify-x (l'arbre principal est propre au sha, mais un commit de plan, un cherry-pick ou un raf peut y arriver pendant la porte : la copie n'en voit rien) ; dépendances copiées : node_modules`), and the branch is no longer held during the gate (the pre-commit lets the lead commit).

- with **`verify.inPlace: true`** and the main tree **clean and at the sha** (`git status --porcelain` empty, `HEAD` equal to the sha): the gate runs **there**, in the repository itself, with its own `node_modules` and its real paths (`verify --gate 6b0d9aa : porte jouée dans l'arbre principal /path/app (propre, au sha)`). A tool that refuses a `node_modules` linked from another tree (Astro: « Could not load …/node_modules/astro/… »), or a test that reads files by a path relative to the checkout, is red in a copy for reasons that have nothing to do with the sha; on 27-10 avatar-pandora and finance-tracker's ux-demo.spec were both green in the main tree and red in the copy. The commands may write their usual ignored outputs there (`dist`, caches);
- otherwise (no `inPlace: true`; or, for the reason named on the line, uncommitted changes, untracked files, or another commit checked out): a throwaway worktree of the sha under the OS temporary folder (`cadence-verify-…`), removed whatever the result, where the **dependencies of the main tree are copied** (`node_modules` of every level and `.venv`; not linked: a copied `node_modules` is a real one for the tools that refuse a link; a `node_modules` that is itself a link is copied by its content; workspace links, relative, are copied as they are and point inside the copy; those that leave the repository, `file:../neighbour`, are redone towards their live target) and the other ignored folders (data, `.env`) are **neither copied nor linked** (L455: a link gave a test that compares paths by `realpath` the main tree back, and turned it red in the copy only; on 28-10, jobmail's `data` weighed 14 GB, maritime's `docs/refdocs` 961 MB). The copy is asynchronous: Ctrl-C received during it is handled at once. The line names the worktree, why the main tree was not used, and the copied dependencies (`… porte jouée dans une copie jetable /tmp/cadence-verify-x (l'arbre principal a des modifications non validées ou des fichiers non suivis) ; dépendances copiées : node_modules`), always **first**: the notice of declared dependencies absent from the main tree (`porte.worktreeDeps`) comes after it. The copy of a large `node_modules` takes time: this is the price of a gate that does not lie.
- **The main tree is read again at the end of an in-place gate (L389, L393; `verify.inPlace: true` only since L1008).** A run integrates its lot into it by fast-forward and a plan commit may land there, possibly while the gate runs. After the steps, `HEAD` and `git status --porcelain` are read again: if `HEAD` left the sha or the status is no longer empty, the output says what changed (`HEAD est passé de 6b0d9aa à 1c2d3e4`, `git status n'est plus vide (2 entrée(s))`), adds `verdict non probant … les ✓/✗ ci-dessus ne sont pas ceux de <sha>` and the exit code is 2 whatever the result, red included. The usual `vert` / `rouge` line is then **not written**: the verdict is not the sha's, replay it. The tree is also read **during** the steps (L1062, every second and when git rewrites its index or HEAD): a write restored before the end counts too (`l'arbre principal a été écrit (à 20:31:05 : A  b.txt) puis rendu`); see [docs/raf.md](raf.md#a-branch-held-by-a-program-the-pending-plan-l695). Two programs no longer move `HEAD` there while it runs (L1109): the engine's integration of a compliant review waits for the gate's end (`ATTENTE …`, [docs/moteur.md](moteur.md)), and the fast-forward of a `cadence run`, which the guard used to let through as a holder, is refused before the tree is touched (`git merge refusé : la branche main est tenue par cadence verify --gate …`): the run ends `refus-integration`, its worktree and branch kept, and its detail names the gesture (`… une fois la porte finie, cadence run --reponse <id> "intègre" l'intègre et le clôt`): a `git merge` replayed by hand would leave the run unclosed. An in-place gate started while the engine reports a lot into that tree plays nothing and exits 2, naming the integration (review of L1109, [docs/moteur.md](moteur.md)). Without `inPlace: true` the gate plays in a throwaway copy (L1008) and neither is held back.

**The gate is always played (L854).** Until 3.0.0 `cadence verify --gate` took over the verdict a wave had recorded at the same sha
(L397, L444, L450, L566) instead of replaying it; that reading left with the waves. The gate is now played at the sha asked, every time; only
the suite of a version commit is not, when it is already green on the same content ([who plays it](releasing.md#who-plays-the-full-suite-and-when)).

**One gate at a time per repository (L934).** A gate takes several minutes; on 27-11 a delivery agent launched it in a shell call with the
default delay (120 s), the call went to the background, the agent launched a second gate beside it on the same tree, and the first ended in a timeout
(`npm test`, code 124), handed back as a red it was not. `cadence verify --gate` now takes a lock of the repository (`verify-gate.lock` in
`<git-common-dir>/cadence/`, shared by its worktrees) for the whole gate: a second gate started while one runs plays nothing, records no verdict and
exits 2 with `verify --gate <sha> : refusée, rien n'est joué — une porte tourne déjà sur ce dépôt (verify --gate <sha>, pid <pid>, depuis <heure>) ; …`.
Wait for the running gate and read its exit code. The lock of a gate whose process died is taken over. A gate played on `porte.gate.host`
([remote-gate](remote-gate.md)) takes no lock: gates there run side by side by design (L403); its local fallback takes it. An agent launches the gate with a delay of
600000 ms, or in the background and waits for its notification ([`agents/livreur.md`](../agents/livreur.md)).

**On another machine (L403).** With `porte.gate.host` in `cadence.yaml` the gate is played by ssh on that host, at the sha pushed there, with a dependency cache; it falls back to the local gate when the host does not answer, and replays locally a command whose connection was lost: [docs/remote-gate.md](remote-gate.md).

**A test that reads the plan (L450).** `porte.gate.readsPlan` is still read, by the pre-push and the plan-side rule: see [porte](porte.md).

**A test the CI plays and the gate does not (L499).** Before the verdict, `cadence verify --gate` writes one line per test command of `.github/workflows/` that `porte.test` and `porte.build` do not play (`parité porte ↔ CI : la CI (<workflow>) joue « <command> », que porte.test et porte.build ne jouent pas …`): the green of the gate says nothing about it, it would only go red in CI. The exit code is not changed. Rules of the comparison: [porte](porte.md).

```yaml
# cadence.yaml
verify:
  inPlace: true    # the main tree or nothing: not clean at the sha → exit 2, nothing is run
  # inPlace: false # the throwaway copy, as when the key is absent (L1008)
```

Absent, the copy, whose first line names the reason: uncommitted changes or another commit, then **a held repository** (L431; its lock is held, by a local task of the lead for instance: `le dépôt est tenu (…)`; a stale lock, dead process, does not count), else the main tree clean at the sha (L1008). `verify.inPlace: true` is still obeyed, as the project's explicit choice: a project whose tools are red in a copy (see the first item above) keeps the main tree, and its in-place gate stays « non probant » if the tree moves. Which dependencies are copied into the throwaway worktree:

- `porte.worktreeDeps: [node_modules, .venv, front/node_modules]` in `cadence.yaml`: those paths, relative to the repository
  (no absolute path, no `..`); one that does not exist in the main tree is reported and skipped;
- absent: the `node_modules` of every level and the `.venv` are copied; the other ignored folders (data, `.env`…, build outputs such as `dist`) are neither copied nor linked. A bare worktree has no `node_modules` or `.venv`: on 26-10 the re-verification of a lot in one gave nine red suites that were only missing dependencies.

Other ignored files the tests read (a private word list, a `.env.test`, a local fixture) are named in `porte.worktreeFiles` (L789; on 19-11 a project's `.termes-prives`, ignored, was missing from the copy: 2 tests red in the copy, green in the main tree). They are copied **in addition** to the dependencies above, whether `worktreeDeps` is declared or not:

```yaml
porte:
  worktreeFiles: [.termes-prives, config/local.json, fixtures/private]
```

- exact paths relative to the repository, files or folders (no absolute path, no `..`, no pattern: `*`, `?` or `[` is refused with its own message, cadence does not expand globs); the missing parent folders are created in the copy;
- **copied, never linked** (a link would give the main tree back to a test that compares paths by `realpath`, L455); a path that is a link in the main tree is copied by its content, **only if that content is in the repository**: a link that leaves it (`.termes -> ../secret`, `etc -> /etc` with `etc/passwd` named) is refused, nothing copied, on a `⚠ porte.worktreeFiles : <path> refusé, rien copié : son vrai chemin … sort du dépôt` line;
- nothing is written outside the copy: a destination folder that leaves it (a link tracked at the sha, `shared -> ../sibl`), is a dead link or is a file gives the same `⚠ … refusé, rien copié` line with its reason, never a raw `ENOENT`;
- in a copied folder, an absolute link into the main tree is remade, relative, towards the same path in the copy; a link that leaves the repository points to its live target;
- nothing else is taken: an ignored file not named stays out of the copy, as before;
- a named path absent from the main tree is reported on its own line and the gate still plays and gives its verdict: `⚠ porte.worktreeFiles : absent(s) de l'arbre principal /path/app, non copié(s) : .termes-prives — un test qui les lit sera rouge dans la copie`;
- a named path already in the copy at the sha (a tracked file) is never overwritten by the main tree's version, and the line says so;
- the copied ones are named: `fichiers ignorés copiés (porte.worktreeFiles) : .termes-prives`;
- the worktree of a `cadence run` takes them too, before the session (L1023; study L1019 § 6: 4 correction passes on a `.termes-prives` or a `dist/` missing from the run), copied the same way, with the same `fichiers ignorés copiés …` line after the launch line; the folders of `porte.worktreeDeps` are hard-linked there like `node_modules`. A built output the tests read (`frontend/dist`) goes in `worktreeFiles`, copied: a hard link would let a build in the run rewrite the main tree's files;
- the [remote gate](remote-gate.md) (`porte.gate.host`) does not send them to the host (they are often private): it says so on a `⚠ porte.worktreeFiles non copiés sur l'hôte …` line.

```
verify --gate 6b0d9aa : porte jouée dans une copie jetable /tmp/cadence-verify-x (l'arbre principal est propre au sha, mais un commit de plan, un cherry-pick ou un raf peut y arriver pendant la porte : la copie n'en voit rien) ; dépendances copiées : node_modules
✓ build (npx tsc --noEmit)
✗ tests (npx vitest run) — code 1
  - test/a.test.ts > R3 — …
verify --gate 6b0d9aa : rouge (1 étape sur 2)
```

Both commands always run, even when the first is red, so the report is whole. A red step lists the failing
tests the output names (the same reading as the gate of `cadence run`) and the test files that do not load (`- test/a.test.ts (ne se charge pas)`, the typical sign of a missing dependency); with none identifiable (or when an unnamed failure is mixed with them), the last 10 lines of the output, each prefixed `  | `: a red that names no test, seen three times under load on 27-10 (L380, B28.17), is no longer a bare exit code.
The whole output of such a step is also written to a file next to the repository's state, `.git/cadence/verify-gate/<time>-<sha>-<step>-<pid>-<random>.txt` (shared by its worktrees), and its path is printed under the tail: `  sortie entière de l'étape (N ligne(s)) : <path>` (L1209, issue #84: the 10 lines of a Maven multi-module build are the reactor summary, the failing module's cause is higher up). Each gate writes a new file, never over another one; the 20 most recent are kept. A file that cannot be written is said (`sortie entière de l'étape non écrite (<cause>)`), never a path; the files of a [remote gate](remote-gate.md) attempt lost on the way are removed with its lines. With `porte.test` in parts, a red part whose own output names no test (a Maven compilation error next to a red vitest test in another part) is shown as well: the tail printed is that part's, and the whole output goes to the file.
On red, the throwaway copy is removed and a line says so; with `--garder` it is kept and its path printed, with the command that removes it (`git -C <repo> worktree remove --force <copy>`), so `target/surefire-reports` or a build log can be read. `--garder` changes nothing on green, in the main tree (`verify.inPlace: true`) or on a host, and says so on red, before the verdict, which stays the last line (on a host, the line points to the detail file only when one was written).
With `porte.testReplay` declared ([porte](porte.md)), the gate does what `cadence run` does: a red test the output names is **replayed alone, twice at most**, in the same throwaway worktree. Green at a replay it is *unstable under load*: the step prints `✓ tests (…) — N test(s) rouge(s) sous charge, verts rejoués seuls (instables sous charge) :` with the names and does not make the gate red; the tests still red stay listed and the unstable ones follow, under a line of their own. A failure the output ties to no test, or a file that does not load, is never replayed and stays red. With `porte.test` declared as a list of parts (L512, [porte](porte.md)), the `tests` step is labelled `dir : run ; dir : run`, every part is played in its folder, a red step also prints `parties rouges : <dir> (code N), …`, and each red test is replayed alone by the `replay` of the part that printed it, in that folder (a name printed by several parts must be green in each of them). When a replay took place and the step stays red, one line says so (`rejeu seul (porte.testReplay) : N rejeu(x), dernier code C — k test(s) confirmé(s) vert(s) sur n`): a replay that fails or runs no test confirms nothing, and the line tells a real red from a replay that could not run. Without `testReplay` nothing is replayed. A step one of whose commands was killed at its delay (code 124) or by a signal (128 + n), in any part, is never replayed and stays red, even when the tests it had time to name pass alone: the rest of its suite was never played. Its line says `une commande a dépassé son délai (code 124) : elle n'est pas allée au bout, rien n'est rejoué ni excusé`, or `été tuée par un signal (code 137, SIGKILL)` (L1345).
Each command has 30 minutes at the full share of workers, up to 4 times more when the load lowers them (local gate, L812, [porte](porte.md)); then its whole process group is killed, code 124. A green step with a command over 70 % of that delay is said in one line before the verdict, with the step, its duration, the delay and the share: `verify --gate 6b0d9aa : étape verte à plus de 70 % de son délai — tests (frontend : npx vitest run) : durée 28 min, délai 30 min, part 93,3 % (L1331)`. In a gate in parts each part is compared with its own delay; the replays alone are not measured; at 70 % or less nothing is printed, and the exit code never changes. Ctrl-C, SIGTERM or a hangup received by cadence kills the running command and removes the worktree before cadence dies.
`--sha` is required (a moving head is not a sha to re-verify) and `--retry` does not apply. Exit code:
**0** green · **1** red · **2** nothing to replay (neither `porte.build` nor `porte.test`), unknown sha, a worktree that cannot be made, or `verify.inPlace: true` with a main tree not clean at the sha, or an environment still stale after the gate's own `npm ci` (L764, L906, below), or, with `porte.gate.install` declared, a red made only of tools not found (code 127, [L1377](remote-gate.md#gateinstall-on-this-machine-l1377)).
The Node of the `.nvmrc` is not selected here: the commands run with the environment of the caller (`PATH` included).

**A stale environment is said before the gate, not after a misleading red (L764).** On 17-11 five gates went red for their environment, not their sha: a `node_modules` installed before the last `package-lock.json` (ol, avatar, codex, jobmail: assets rebuilt with the old Tailwind, tests skipped), a Node on the `PATH` refused by the project (evatosorus, avatar, codex: Astro 7 refuses Node 22.22.3). Before playing, in the folder where it will play (the main tree, or the copy with its copied dependencies and the lockfile at the sha), the gate reads `scripts/environnement-porte.mjs`:

- **(a)** for every folder of the repository that has a `package-lock.json` and a `node_modules`, at any depth (L907; `node_modules`, `.git`, hidden folders and `dist` are not walked): each package whose installed version (`node_modules/.package-lock.json`, written by npm at each install) is not the lockfile's, and each package the lockfile asks for that is not installed (optional ones excepted, which npm may skip without failing: another `os`, an install script that fails, `omit=optional`. A missing optional `file:` link is read as a gap, so the gate runs `npm ci`: nothing says beforehand that npm would skip it, as after a pulled lockfile, a deleted link or a fixed install script; once that `npm ci` has succeeded without it, it is no longer a gap, L1200. A `file:` package inside the repository that is missing from the folder where the gate plays is never taken from the main tree: unless optional, it stays a gap, and the fix names the folder to restore or commit, L1355). Each direct dependency is also read from its own installed `package.json`, where Node resolves it (the nearest `node_modules` going up), so a stale direct dependency is seen even without a hidden lockfile or when that lockfile disagrees with what is on disk: on 26-11, `verify --gate fbc8dd08` of maritime saw `services/api` but not `frontend/node_modules` (maplibre-gl 5.24.0 installed, 6.19.0 in the lockfile); a folder with a `package-lock.json` but no `node_modules` of its own (hoisted monorepo) is judged on what it resolves above, and once one of its direct dependencies resolves there, another that nothing resolves is reported absent (L1061; when none resolves, it is a sub-project never installed and is not judged); npm's hidden lockfile also gives each installed package the lockfile no longer lists (`happy-dom 20.0.0 installé, absent du lockfile`), and each package installed at the lockfile's version from another archive: a different `integrity`, or, when the integrity is not on both sides, a different `resolved` (another commit of a git dependency); a registry mirror with the same integrity is not a gap (L1105: two lockfiles that differ only there no longer read the same). Integrities are compared on the strongest algorithm both carry (an old `sha1` lockfile and a `sha512` install are not judged), sources without their credentials (a renewed token is the same archive). A link (workspace, `file:` dependency) is compared too: added to the lockfile and missing (`shared absent (lien vers packages/shared au lockfile)`), removed, or pointing elsewhere (`a lien vers libs/a installé, vers libs/b au lockfile`). A hoisted sub-project also reads the archive of what it resolves above in that `node_modules`' hidden lockfile, when it holds the installed version. Links are also read on the disk (second review of L1105): each direct dependency and each top-level link of the lockfile, so a link the hidden lockfile still lists but that was deleted is absent, and a sub-project without `node_modules` compares the link it resolves above (a registry package where the lockfile wants a link, a link where it wants a registry package, a link to another folder); a symbolic link into a package manager's store under `node_modules` is not such a link. No URL is written with its credentials, in a gap or in the tail of a failed `npm ci`: everything before the `@` is masked, name included (`https://***@…`; only the user of an ssh URL, `git@`, stays), and the value of a token-like parameter (`?token=***`, `?jwt=***`; a name that contains `token`, `auth`, `key`, `secret`, `sig`, `pass`, `cred`, `jwt`, `bearer` or `pwd`). Sources are compared without the user part but with the values of their parameters: two archives that differ only by a masked value are a gap that names the parameter, not its value (`même adresse au lockfile à la valeur masquée près de objectKey`; review of L1105);
- **(b)** the `node` found by the `PATH` of the gate's commands (not the one running cadence) against `.nvmrc` / `.node-version` of the root (never to the patch: always the same major — `24` means 24.x.y —; when an `engines.node` is declared it alone gives the minimum, so warhammer40k's `.nvmrc` 22.23.5 with `engines.node >=22.12.0` accepts Node 22.22.3; without one, `22.23.5` is a minimum within 22, so 22.23.6 holds it; an alias such as `lts/*` judges nothing) and `engines.node` of the root and of each installed folder (usual semver ranges: `>=`, `^`, `~`, `x`, `||`, hyphen; an unreadable range judges nothing). Every Node problem gets the same fix command (L1061): `cd <repo> && nvm install <v> && nvm use <v>`, `<v>` being the `.nvmrc` version when it satisfies `engines.node`, otherwise the one of `engines.node` (its major alone when the whole major satisfies everything; each alternative of an `a || b || c` range is tried, the last one first: `.nvmrc` 22 with `^20.19.0 || ^22.12.0 || ^24.0.0` gets `nvm install 22`); when no version satisfies them all, the fix says to reconcile them in the repository instead of giving two contradictory commands, even when only one of them names a version (`.nvmrc` 20 with `engines.node <18` no longer gets `nvm install 20`, which would leave the second problem).

**A `node_modules` behind its lockfile is brought up to date by the gate itself (L906).** On 26-11 a run on maritime was handed back `environnement-perime` (489 gaps in `services/api`, for a lot that only touched the frontend) and the lead's `verify --gate` was refused the same way, though the fix was known. Now, for each folder stale under (a), the gate runs `npm ci` in that folder (in the folder where it plays: the main tree, or the disposable copy, which then follows the lockfile of the sha), with the gate's environment, says it with the time it added, then reads the environment again and plays:

```
verify --gate 6b0d9aa : services/api/node_modules en retard sur services/api/package-lock.json (489 écart(s)) : npm ci joué dans /path/app/services/api (41,2 s)
```

A folder that is up to date never sees `npm ci` (one that lacks an optional `file:` link does, at each gate, even when npm skips it every time, (a) above); with several stale folders a last line gives the total time added. Only the lockfile is fixed this way: a Node outside (b) is still handed back (the gate does not change the Node of the session). The gate hands back only when `npm ci` fails (15 min at most): its folder, exit code, the end of its output and the gaps read before it are the first problem of the list below.

A failed `npm ci` never leaves a folder without its dependencies (L906/t1): `npm ci` empties `node_modules` before installing, so the gate first sets the folder's `node_modules` aside (renamed to `.node_modules.avant-npm-ci` in the same folder, no copy), lets `npm ci` install afresh, then drops the old one when it succeeds, or removes the partial install and puts the old one back when it fails — the lead's tree stays usable, as stale as before the gate. A set-aside folder left by a killed gate is put back at the next gate. Only the folders of a `package-lock.json` that git tracks or does not ignore are read (L906/t2, note of L908): a copy under an ignored `tmp/` is outside the gate, never read, never `npm ci`'d.

When the environment is still stale (a failed `npm ci`, a Node outside (b)), nothing is played and the exit code is 2 (not a verdict, nothing recorded for the pre-push hook):

```
verify --gate 6b0d9aa : npm ci en échec dans frontend (code 1, 3,4 s), son node_modules d'avant remis en place — la porte n'est pas jouée
verify --gate 6b0d9aa : environnement périmé, rien n'est joué (ses rouges seraient trompeurs) :
  - npm ci a échoué dans frontend (code 1, 3,4 s), joué par la porte parce que frontend/node_modules n'est pas à jour de frontend/package-lock.json (1 écart(s) : tailwindcss 3.4.17 installé, 4.1.0 au lockfile) :
      | npm error code ERESOLVE
      | …
    remise à niveau : cd /path/app/frontend && npm ci
  - le Node du PATH de la porte est v22.22.3, package.json (engines.node) demande >=24.0.0
    remise à niveau : cd /path/app && nvm install 24 && nvm use 24, puis relancer la porte depuis un shell où « node --version » la donne (…)
  (faux positif : CADENCE_PORTE_ENV=jouer joue la porte quand même)
```

**A lot that changes a lockfile is gated on `node_modules` installed from that lockfile (L963).** On 29-11 a finance lot went green at its gate and red in CI on react-router 1.170: the gap reading of (a) compares versions only, so it does not see an extra package, a lockfile that `npm ci` refuses (out of sync with `package.json`), or what an `npm install` of the session left behind — CI runs `npm ci`. Now, when a folder's `package-lock.json` differs from the one at the lot's reference (`origin/HEAD`, `origin/main`, `main`, `origin/master` or `master`, the first that exists, for `verify --gate`; the run's target for a `cadence run`), the gate runs `npm ci` there before playing, even with no gap, and says it:

```
verify --gate 6b0d9aa : ./package-lock.json changé par le lot (contre origin/main) : npm ci joué dans /path/app (38,5 s), la porte joue sur les node_modules de ce verrou
```

**A copy whose lockfile is not the one its `node_modules` came from gets `npm ci` (L1023).** The throwaway copy of `verify --gate` and the worktree of a `cadence run` take their `node_modules` from the main tree, installed there from the main tree's lockfile. When the copy's `package-lock.json` differs (main tree at another commit, lockfile changed without a commit), the gap reading of (a) still misses an extra package or a package at the same version from elsewhere (study L1019 § 6: 9 correction passes on a stale `node_modules`). Such a folder, with a `node_modules` and no mark of an `npm ci` from that exact lockfile, now gets `npm ci` in the copy, like a stale one, with its own line; the main tree is untouched. At a run's launch it happens before the session; a failure hands the run back at 0 $, with the main tree's gesture:

```
cadence run 20261210095011-42 (lancement) : ./node_modules copié de l'arbre principal, installé depuis un autre ./package-lock.json (L1023) : npm ci joué dans /path/.cadence-run/app-20261210095011-42 (37,9 s)
```

After each `npm ci` it plays, the gate writes the lockfile's sha256 to `node_modules/.cadence-verrou` (replaced, never written through a hard link to the main tree's): the next gate on the same lockfile does not run it again. A lockfile equal to the reference's, a folder without `node_modules`, or no reference (outside a git repository) changes nothing. When `npm ci` refuses the lot's lockfile (`EUSAGE`, « in sync », `Missing: … from lock file`, `ERESOLVE`, `ETARGET`…), the fix line says to run `npm install` in the folder and commit `package.json` and `package-lock.json` together, since CI will fail the same way; `verify --gate` stops with code 2, and a `cadence run` turns it into a red gate that the session fixes ([cadence run](v2/2026-11-09-cadence-run.md)). A network failure stays a stale environment. Code: `scripts/verrou-lot.mjs`; tests: `test/verrou-lot-l963.test.ts`, `v2/test/run-environnement-l764.test.ts`.

In a disposable copy, the fix commands left to do by hand name the **main tree**, never the copy (it is removed when the gate ends): the copy takes its `node_modules` from the main tree, so `cd <repo>/frontend && npm ci` there fixes the next gate. That holds only when the main tree's `package-lock.json` is the one of the sha; otherwise (main tree at another commit, `HEAD ≠ sha`, or lockfile modified) no command can, and the line says so: `remise à niveau : aucune possible depuis l'arbre principal <repo> : … — CADENCE_PORTE_ENV=jouer joue la porte quand même ; sinon la rejouer une fois l'arbre principal au sha et « cd … && npm ci » fait`.

`CADENCE_PORTE_ENV=jouer` plays the gate anyway, after the same lines (a red may then come from the environment). The same reading guards the gate of a `cadence run` ([cadence run](v2/2026-11-09-cadence-run.md)). `CADENCE_TEST_WORKERS` is set for the build, the tests and the replays, as a `cadence run` does (L350): the value of the caller's environment when it is a positive integer, otherwise cores ÷ session cap (`CADENCE_MAX_SESSIONS`, 2 by default) lowered to the cores the load leaves free, a quarter of that share at least, written before the steps with its reason ([the gate](porte.md#what-the-gate-does-with-a-red), L812), so a `testReplay` such as `--maxWorkers=$CADENCE_TEST_WORKERS` works from a plain shell.

**The verdict is kept per sha, and a push is checked against it (L426).** Each `cadence verify --gate` that ends **green (0) or red (1)** writes its verdict under the sha in `.git/cadence/gate-verdicts.json` (shared by every worktree of the repository; the last verdict of a sha replaces the previous one; the 200 newest shas are kept; until 3.0.0 a verdict read from a wave's state counted as well). Exit 2 (nothing to replay, `verdict non probant`) writes nothing: it is not a verdict. **The gate of a `cadence run` writes there too (L786).** Each full gate a run plays writes its verdict (green or red) under the sha it judged, the one the run then integrates, with the same code as `verify --gate` (`scripts/verdicts-porte.mjs`): on 19-11 the push of a sha a run had just integrated with a green gate was refused « aucun verdict de la porte pour ce sha ». A run with no gate command (`--sans-porte`) writes nothing. The run plays exactly the steps of `verify --gate`, read by the same code (`scripts/etapes-porte.mjs`): `porte.build`, then `porte.test`, as a string or as parts, each part in its folder (review r1: the run used to drop a test declared in parts, so on warhammer40k it played the build alone); a `test` that `verify --gate` would refuse is not played at all and the run stops in `sans-porte`, naming it. The verdict is written only for a tree equal to its commit: the sha is read **before** the gate, and nothing is written when `git status --porcelain --untracked-files=all` is not empty before or after the gate (a file the session left uncommitted, a file the gate wrote) or when `HEAD` moved; the run's log says why (`porte du run : aucun verdict noté pour <sha> — …`) and the push then asks for `verify --gate`, which refuses such a tree for the same reason. When the target branch advances during the gate, the gate replayed on the rebased sha writes that sha's verdict, the one integrated. The `pre-push` hook (`raf hook pre-push`, the one `raf hook install` adds) then refuses, with exit 3, a push of a branch (`refs/heads/…`) **whose local sha has no green verdict**, when the project declares a gate (`porte.test` or `porte.build`; none declared, nothing is asked; under `porte.push: ci` the main branch goes on its CI, see [porte](porte.md#the-main-branch-judged-by-its-ci-push-ci-l1354)):

```
raf: push refusé — 6b0d9aa : aucun verdict de la porte pour ce sha ; la rejouer : cadence verify --gate --sha 6b0d9aa (vert, le push passe) ; CADENCE_PUSH_UNGATED=1 git push … pour passer outre
raf: push refusé — 6b0d9aa : sa porte est rouge (verdict du 2026-10-29) ; la rejouer : …
```

This is the exit code of the gate itself, not a pipe's: on 29-10 a project was pushed with a red gate because its exit code had been hidden by `| tail -1` (the same loss as 28-10). `CADENCE_PUSH_UNGATED=1` in the environment of the `git push` lets the push through and says so on stderr (`push passé outre`); `--no-verify` still skips the hook as for any hook. A gate still under the old key `orchestrate:` (no longer read since 3.1.0, L1040) refuses the push of a branch, verdict or not, with the refusal and `cadence migrate` named, never a push let through with no gate; the same variable overrides. **A commit that changes only the plan takes its parent's verdict (L432).** The `raf done` commit above a sha with a green gate touches nothing but the plan (`.cadence/raf.yaml`, or the file named by `plan:` in `cadence.yaml`): the hook walks down the commits whose only changed file is the plan, each with a single parent (up to 50 stacked), and uses the first verdict it finds, so no full suite is replayed for it. **A plan-only commit is wider when `porte.gate.readsPlan` is absent (L786):** every file of the commit is the plan, a file under `.cadence/` (the request register `.cadence/demandes/`, archives, notes) or a file `plan.onWrite.files` declares (the published copy of the plan), never `cadence.yaml` (its gate commands change what is judged); a lot created with its request (`.cadence/raf.yaml` + `.cadence/demandes/D-n.json`) above the sha a run integrated no longer asks for a new gate. The `plan.onWrite.files` that count are those of the `cadence.yaml` **of the commits crossed and of the sha whose verdict is taken over**, never of the working tree (review r1: an output declared afterwards, or only in the working tree, does not inherit a verdict judged without it); the review guard below reads them in the commit it judges, with the same definition (`src/plan/plan-side.ts`). A test that reads another file under `.cadence/` (`.cadence/docs-ok.yaml` read by `raf check`) declares `porte.gate.readsPlan`, as a test that reads the plan does: otherwise a commit that changes only that file takes the verdict below and the red it would cause is not seen. With `readsPlan` declared, only a commit whose files are the plan and documents of the request register (`.cadence/demandes/<id>.json`, L920) is crossed: a register-only commit (`registre: D-4 livrée`), or plan + register together, takes the verdict below exactly as a plan-only one does, with no `CADENCE_PUSH_UNGATED`; one more file of any other kind (code, `.cadence/docs-ok.yaml`, `.cadence/demandes/archive/…`) and the gate is due again. On 27-11 the push of « registre: D-4 livrée » was refused on ol-companion, which declares `readsPlan`: the whole gate to replay for one JSON. A verdict of the commit itself takes precedence; a red verdict below stays red; a commit that also touches another file, a merge commit, a root commit and a stack with no verdict below get none (the message is the usual one, naming the pushed sha). A deleted branch, a tag and an unreadable verdict file (read as « no verdict ») are handled as follows: deletions and tags are not checked, a damaged file refuses the push until the gate is replayed (which rewrites it). A `cadence.yaml` that cannot be read lets the push through. The check applies where the hook is installed: the `pre-push` block of `raf hook install` (L766). Until 3.0.0 a wave also installed it, and left a gate-only `pre-push` hook behind when it freed the repository; a repository that still has such a hook keeps it.

**A commit of `cadence migrate` takes its parent's verdict too (L1031).** On 03-12 the commit of a `cadence.yaml` that `cadence migrate` had only renamed (`orchestrate:` → `porte:`) asked for a full gate at the push, a Maven build on canopy-geoserver. `cadence migrate` now proves its change is mechanical: it resolves the gate of `cadence.yaml` before and after (`readPorteConfig`, the same as `verify --gate`) and, when it is the same, writes in `.git/cadence/migrations.json` (shared by every worktree, the 20 newest kept) the blob before and after of each file it wrote: `cadence.yaml`, the moved plan, the readers of its path it rewrote. The hook crosses a commit with one parent that carries the whole record of one `migrate`: its changed files are exactly these, each gone from the blob before (in the parent) to the blob after (in the commit). It then takes the verdict below, as for a plan-only commit; the two kinds can stack. Any other change of `cadence.yaml` keeps the gate: a key edited by hand, before or after `migrate`, another file in the same commit, a partial commit (the rewritten reader alone, or only the plan move that `git mv` staged: its tests can be red), a merge, `migrate --dry-run` (it attests nothing), a commit pushed from a clone where `migrate` did not run. A red verdict below stays red.

**A pushed lot commit needs a code review verdict written after it (L766).** The same hook then refuses, with exit 3, a push of a branch that carries a commit citing a lot of the plan with no code review verdict **posterior to that commit**. Lived three times (13-10, 16-11, 17-11): on maritime-atlas, `git push origin main` after closing one lot carried `3c15a11f` of Q-LEG10, integrated by its `cadence run` but never reviewed, while the gate was green at that sha. The commits judged are those the push carries: `remote..local`, or, for a new branch or a remote sha unknown here, those no ref of the remote already has (`--not --remotes=<remote>`). A commit's lots are read from its **subject** only (L771, L806), the same rule as `raf commits` and `raf check` ([raf.md](raf.md)): the lots of the scope (`fix(L770): …`) when it cites some, otherwise those of the prefix before the colon (`L770 : …`; in « L113: titre … (test L62 R8) », L62 is a citation, not a lot), otherwise none for a `registre:` commit and, for a `plan:` commit, only the ids that open its description (`plan: L3 clos` is L3's, `plan: crée L2 (L1 cité)` no lot's), otherwise the ids of the subject (`… (L769)`); ids quoted in the body (« depuis L679 », `probe-L485-bords`) are references, not lots reviewed with the commit. The subject **and the body** may say that these lots belong to another project (« The lot of another project named in words », below). Plan commits, release commits (the files decide, as for `raf done`), commits whose every file is the plan, a file under `.cadence/` or a file of `plan.onWrite.files` (L784: `plan: L779 et L780 ouverts (D-28)` touched `.cadence/raf.yaml` and `.cadence/demandes/D-28.json` and was refused as unreviewed code of L779 and L780 at the 2.0.16 release; `cadence.yaml` beyond its `plan:` key stays work), commits citing no lot, acknowledged ones (`raf ignore`), those matching `ignore:` and those older than the plan's adoption pass. « Posterior » reads the plan as it is now in the repository, so the verdict may sit in a plan commit above the pushed sha, which is not pushed (the `livreur` pushes the sha alone, then the lead pushes the plan commit):

- native plan: the lot's `review` (`raf review <lot> "verdict"`) read that commit or a descendant of it (`review.commit`); a verdict written by hand without a `commit` counts, as for `raf done`; a review noted before the lot had commits (`commit: null`) does not. The check applies once the plan requires the review (`reviewSince`, `raf review enable`);
- read-only plan: a **verdict note** was added to the lot after that commit: a plan commit descending from it (towards `HEAD` or the pushed sha) adds a verdict note its parent did not have, or the working tree adds one above `HEAD` (revue r1: the history of the plan, not a count in today's plan, so that on a plan with a single note, like maritime-atlas's `fields.notes: note` that `raf.py note` replaces, a second review counts and a later note does not erase the review; the same verdict text written again does not count). A verdict note is a note (the `notes` field, mapped by `plan.fields`) whose text contains the fixed text that `porte.verdict` writes before `{verdict}` in its last quoted argument (`python3 scripts/raf.py note {lot} "revue de code : {verdict}"` → `revue de code :`). Without `porte.verdict`, or with no fixed text before `{verdict}`, nothing is required.

```
raf: push refusé — 53b0cf2 emporte des commits de lots sans verdict de revue postérieur : L2 (53b0cf2) ; relire puis noter le verdict : raf review L2 "verdict" ; ou pousser seulement le relu : git push origin 9ac0876:main ; CADENCE_PUSH_UNREVIEWED=1 git push … pour passer outre
```

The message names each lot with its unreviewed commits, the gesture that records the verdict (`raf review`, or the project's `porte.verdict` command with the lot filled in), and, when there is one, the newest first-parent commit of the range whose history holds none of them, to push alone. A lot reviewed then committed again is refused for the new commit only. `CADENCE_PUSH_UNREVIEWED=1` lets the push through and says so on stderr (`push passé outre`); this guard runs after the gate's, and a failure of its own (an unreadable plan) lets the push through with the line `revue de code au push non vérifiée : …`. Deleted branches and tags are not checked.

**A lot cited with a sibling project is judged in that project's plan (L978).** An article commit of a multi-repository lot names the project whose plan holds the lot, in the scope of its subject: `content(L41 avatar-pandora): …` committed in claude-code-codex. Lived on 30-11: `3a0e039` was refused because claude-code-codex has its own L41 (done on 25-10), while the conform review was recorded on L41 of avatar-pandora. A part `<lot> <project>` of the scope (one lot id, one word that is not an id; `fix(L41 avatar-pandora, L12): …` mixes both) is now looked up in the plan of `<project>`, a sibling folder of the repository (a subfolder of the parent folder of the main checkout, worktrees included) that has a cadence plan, loaded with its own `cadence.yaml`; the homonymous lot of the current repository is ignored for that commit. The verdict must be later than the judged commit (review r1 of L978). Proof by sha first: when the sibling's lot declares the current repository in its `repos:`, its `raf review` records the sha it read here (`review.repos`), and the verdict covers the judged commit only if that sha is the commit or a descendant, whatever the dates, committed or not. Otherwise proof by date: a commit of the sibling's plan whose *author* date is no earlier than the judged commit's committer date adds the verdict (a rebase or an amend of the sibling's plan keeps the author date, so it cannot make an old verdict look new), and the lot's review is not dated a day before the judged commit; a verdict only in the sibling's working tree has no date and does not count — commit the plan. Native plan: the lot's `review` (`raf review`) changes; read-only plan: a verdict note, with the key of the sibling's `porte.verdict` (the current project's key when it has none). Naming the current project (`fix(L12 codex): …` in codex) is an ordinary commit. The refusal names the lot with its project, `avatar-pandora:L41 (3a0e039)`, and the gesture to make there, `(dans avatar-pandora) raf review L41 "verdict" puis commiter le plan`. A project that is not a sibling with a plan, an unreadable plan, or a lot absent from the sibling's plan is refused, before any lot without verdict, with a line that names it (`3a0e039 (L41 avatr-pandora) : projet « avatr-pandora » inconnu : aucun projet frère de ce nom avec un plan cadence dans <dossier parent>`); `CADENCE_PUSH_UNREVIEWED=1` still overrides. Only the scope is read this way: `L770 corrige …` without a scope keeps its meaning.

**The lot of another project named in words (L806).** Lived on 22-11: an article written in codex for L41 of evatosorus, its body saying « lot du plan d'evatosorus », was refused at the push for lack of a verdict on L41 of codex, then `cadence deliver` wrote `delivered` on L41 of codex (cc1af3b). The lots stay those of the subject (above); words in the subject or the body say which project they belong to, when they name a sibling folder that has a cadence plan (never a plain word: « L12 de la vague », « plan de reprise » change nothing, nor the current project):

- « lot du plan d'evatosorus », « lots du dépôt de pandora », « lot d'evatosorus », in the subject or the body: **all** the lots of the subject are that project's;
- « L41 d'evatosorus », « L41 de evatosorus », in the subject or the body: that lot only is that project's, the others of the subject stay here;
- « plan d'evatosorus », « dépôt de pandora » without the word « lot »: only in a subject whose scope or prefix names no lot. A scope or a prefix that names the lots wins over them: `fix(L5): le hook lit le plan d'evatosorus` stays L5 here (review r1);
- a quotation (`« … »`, `"…"`, `` `…` ``) is not counted, in the subject or the body: a commit that describes « lot du plan d'evatosorus » does not say it.

A lot of another project is then judged as the scope `<lot> <project>` above, and `cadence deliver` does not mark it delivered here (`src/push/sujet-lots.ts`).

**Where the hook runs (L766 r1).** When `core.hooksPath` points inside the tracked tree, `cadence run` installs no hook there: on maritime-atlas (`.githooks`) the push of 17-11 would have gone through again. `raf hook install` now adds a durable `pre-push` block that calls `raf hook pre-push` on every push, from a `cadence run` or by hand; in a tracked hooks folder it is a file of the repository, to commit once. A `cadence run` keeps that block and writes no hook of its own, as the waves did until 3.0.0.
