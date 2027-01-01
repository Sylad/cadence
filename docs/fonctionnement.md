# How cadence works

New to the vocabulary? Start with [the notions of cadence](concepts.md); this page is the mechanics.

A versioned plan (`raf`) tied to the commits, one fresh session per request in its own worktree (`cadence run`), the
project's gate played by the program, a lead that decides and re-verifies, then deliveries proved by their effect.
Three figures go from the isolated lot to the tool itself. Dashed boxes are conditional steps; a
box with a blue outline is where the work is kept or checked.

## 1. The life of a lot in the plan

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="fonctionnement-lot-dark.svg">
  <img alt="A lot goes from todo to doing, receives commits that cite it, gets its review and UX verdicts, becomes done, then is delivered by cadence deliver" src="fonctionnement-lot-light.svg">
</picture>

The plan (`.cadence/raf.yaml`, or the file `cadence.yaml` names; a legacy `docs/plan/raf.yaml` is refused since 3.1.0 until `cadence migrate` moves it) is the single source of truth:
`raf check` reports every commit that cites no lot (unless a motivated `raf ignore` covers it).
`hook.autostart` in `cadence.yaml` sets what the pre-commit hook does with a commit that cites a lot
still `todo`: `warn` (the default), `refuse`, or `start` it in the same commit. `raf done` is refused
while a sub-task is open. A delivery is finished only when its effect checks pass.

## 2. A lot in a run

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="cycle-run-dark.svg">
  <img alt="The lead picks a lot and launches cadence run: one session writes code and tests in its own copy, the gate runs once, the work is integrated, the lead delivers" src="cycle-run-light.svg">
</picture>

`cadence run "<request>" --lot <lot>` gives the request to one fresh session in its own worktree
(`../.cadence-run/`, branch `cadence/run-<id>`): test first, commits that cite the lot. The program then plays the
[gate](porte.md) once (`porte.build`, then `porte.test`, a red test replayed alone before it counts); a red goes back to
the same session for one fix. Green, the program rebases the branch on `main`, replays the gate if `main` moved, and
fast-forwards `main`; nothing is pushed. A question of the session stops the run in `attente` until the lead answers
(`cadence run --reponse`). Detail: [cadence run](v2/2026-11-09-cadence-run.md).

What a run does not do stays with the lead, each step in a run or an agent of its own:

- `screen: page` or `spec: true`: the **mockup and sheet** first ([spec](spec.md)), the mockup reviewed by the
  `ux-reviewer` (mockup mode), the sheet by the `code-reviewer`; then the **acceptance tests**, written from the sheet by
  a session other than the one that codes, committed red ([acceptation](acceptation.md)).
- the **code review** by the `code-reviewer` agent, advised on Opus, or Sonnet for a small lot (`review.smallLines`,
  L976), recorded with `raf review`; a defect on a case the ready sheet does not write becomes a lot under this one
  ([echanges-ia](echanges-ia.md), L1133); a non-compliant review gets a new run on its findings, which passes to Fable for the
  third correction pass or after two non-compliant reviews (L726, under the cost ceiling of L971); code reviews (`raf review`) and
  UX reviews (`raf ux`) both count, and a run started again on a new non-compliant UX review is a correction pass too (L874).
  The reviews counted are those the plan keeps (the verdict and those it replaced since the last compliant one,
  `prior_reviews`, L1140), those the earlier runs of the lot saw, runs started from a worktree of the repository included (removed since, too:
  the repository notes where each run wrote its state), the pending ones, and the automatic review left in
  `<parent>/.cadence/revues/<repository>-<lot>.md` (`VERDICT:` line), even when it never went through `raf review`
  ([raf](raf.md)).
  A read-only plan gets no `raf review`: each run of the lot started again after an integrated run is a correction pass, and
  the 3rd pass goes to Fable (L1005).
- for a `visible` lot, the **UX review** by the `ux-reviewer` (conformity to the mockup when there is one), and the UX
  verdict: the human's, or the lead's with `lead.ux: lead`.

The lead re-verifies itself (git log, tests, build, `raf check`) before `raf done`, delivers one project at a time, and
never pushes a HEAD above unreviewed work (only the lot's sha). The step-by-step version is in [lead.md](lead.md).

## 3. Putting cadence itself in service

Every folder cadence writes to, this one included, is listed in [config.md](config.md#where-cadence-writes).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="fonctionnement-service-dark.svg">
  <img alt="The cadence code on the PATH is a separate worktree, updated only by npm run service on a reviewed sha" src="fonctionnement-service-light.svg">
</picture>

On the cadence repository itself, the `raf` and `cadence` commands of the `PATH` do not read the
working repository's `dist/`: they read a separate worktree under `~/.local/share/cadence`, updated
only by `npm run service -- <sha>`. The command refuses a sha that is not an ancestor of `HEAD` and a
sha that cites a lot not `done`, unless every commit of that lot is reverted under the sha, so a run cannot put unreviewed code in service (for a recurring lot, a commit of an [ended pass](raf.md#recurring-lots-every-l1290) counts as done).
The lot's status (`todo`, `doing`, `dropped`) does not matter, nor does the title of the `git revert` when it undoes the commit
exactly; in the middle of a series of reverts, the lot still blocks. In the
working repository, `npm run build` is a typecheck only. A commit that only touches the plan or `.cadence/` (a « plan: » or « registre: » commit) never blocks, whatever lot it cites. The command keeps the copy in service and the 3 put in service before it (rollback), removes the older ones unless a live process still uses one ([below](#the-copy-a-live-command-has-loaded-l1389)), and says what it purged (number of copies, space freed). It also synchronises `plugins/cadence-hud` of the new copy into the local `cadence-hud` mod (`~/.claude/mods/cadence-hud`, `.claude-plugin/types` left alone), so the mod Claude Code loads is never an older release.

### The copy a live command has loaded (L1389)

A command launched through the `PATH` loads the copy in service at that moment, and reads some of its files much later (`cadence run` reads the
brief of a correction after a red gate). Once the link has moved, its command line leads to the new copy: lived on 01-01, a run of 54 minutes lost
because its copy had been removed. So `npm run service` notes, just before and just after it moves the link, every live process launched through it
and the copy it loaded, in `~/.local/share/cadence/tenues/`. The copy then stays, whatever the number of versions put in service since, until that
process ends, killed included; the next `npm run service` removes it. It holds for every command (`cadence run`, `verify --gate`, `moteur`, `salle`…),
none has to declare itself. When in doubt the command keeps more: a process started within the minute before the switch holds both copies, and one
older than the copy in service that was never noted holds them all. A note that cannot be written stops the command before the link moves; an
unreadable note of a live process stops the removal, with a warning that names the file. This reads `/proc`: on macOS nothing is detected.

A run paused on a question has no process, so it holds no copy. `cadence run --reponse` resumes it with the copy now in service; when the copy it
was launched with is gone, the page `docs/analyse.md` joined to its brief is taken from the current copy, and the run says so.

Since `npm run service` refuses a sha with open lots under it, the copy did not follow the releases by itself
(lived on 01-12: 2.0.18 in service, 2.0.22 published). A tag `v<x.y.z>` of a **published** version skips that gate:
its `package.json` carries that version and the tag points exactly at the published commit (its sha equals the
`gitHead` of `npm view <name>@<x.y.z> gitHead`), so it already passed the publication guards; any other sha still goes
through it. An annotated tag proves nothing, nor does a tag moved to another commit; registry unreachable or without
`gitHead`: no exception, the gate applies and the message says why (L984). A published tag also skips the
ancestor-of-`HEAD` check: `git fetch --tags` is enough, the lead's checkout need not be pulled first; a tag missing
locally is refused with `git fetch --tags` in the message (L964). The publication says the same on its day: the last
step of `publish.yml` turns the run red when the registry does not give the tag's commit as `gitHead` (10 tries, 15 s
apart), since `npm run service` would then refuse the version; and `cadence release` prints `npm run service --
v<x.y.z>` right after `npm view`, in a repository that has a `service` script. `cadence lead tour`
and `cadence session start` compare the version in service with the npm `latest` dist-tag (semver, prereleases
included) and say ⚠ when it is behind, with the command to run: `cd <cadence repository> && git fetch --tags && npm run
service -- v<latest>`. The registry is asked with a 3 s timeout and its answer kept one hour in
`~/.local/share/cadence/registre-dist-tags.json`, so an unreachable registry costs 3 s at most.

Until 3.0.0 a third program, the waves of `cadence orchestrate`, chained the steps of several lots in many sessions,
each with a token budget; it was removed (L850-L856), and its budgets with it.

## Permanent rules

- **Session cap.** As many sessions or subagents running at once as the cap (2 by default, set by the
  human with `CADENCE_MAX_SESSIONS`), live `cadence run`s included. The lead never raises it itself.
- Two runs of one repository work side by side, each in its own worktree, only on lots that share no resource
  (`uses:`); the lead does not commit files a run holds.
- A session cannot ask the human anything: it stops and reports, and the lead brings the question back.
- A sealed acceptance test that contradicts its sheet is corrected by the lead with
  `cadence spec reseal <lot> <test> --reason "…"`, never by editing `acceptation.json`; a lot closed by hand
  and left at `vert: false` is put back to green with `cadence spec green <lot>` (L366).
- Deliveries and the `raf ux` / `raf review` verdicts belong to the lead, one project at a time.

See also [cadence run](v2/2026-11-09-cadence-run.md) and the [lead tour](lead.md#lead-tour).
