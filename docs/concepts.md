[← cadence](../README.md)

# The notions of cadence, for a human

cadence has a rich vocabulary, faster than its pages. This one explains each notion briefly,
**in the order you meet them**, with one figure; the detail stays in the pages it links, and the
[glossary](#glossary) is the one-line version. Keep one thing: the journey of a lot ([figure](#the-steps-of-a-lot)).

## Plan and lot

The **plan** is a file in your repository (`.cadence/raf.yaml`): what is left to do, and done.
Each item is a **lot**: a piece of work finishable in a day or two, with an identifier (`L12`), title,
estimate and status (`todo`, `doing`, `done`, or `dropped`). A commit that belongs to a lot cites it in its subject:
`feat(L12): …`. That link is the whole idea: a commit tells its lot, a lot tells its commits.
`raf` reads and writes the plan; `raf check` lists commits citing no lot. Detail: [raf.md](raf.md).

## Verdicts

A lot is finished not when its code is written but when two independent readers say so, and the plan keeps their word:
the **review verdict** (`raf review`) says the code is compliant, the **UX verdict** (`raf ux`) says the screen is
usable (a `visible` lot). A verdict is recorded by the lead (on the reviewer's report, and for the UX verdict on the human's word), never by the session that wrote the code. `raf done` is refused while a sub-task is open. Detail: [raf.md](raf.md).

## Session and run

A **session** is one fresh Claude Code run with a brief and a single job (code, review, fix). It
remembers nothing of the previous one: what it needs is in the brief and the repository. A **run** is one
`cadence run "<request>" --lot L12`: one session works on one request in its own copy of the repository, the program
plays the gate, then integrates the work. A session cannot ask you anything: when stuck it writes its question and
stops; the question comes back through the lead (`cadence run --reponse`). Detail: [cadence run](v2/2026-11-09-cadence-run.md).

Until 3.0.0 a **wave** (`cadence orchestrate`) chained several lots and their steps in many sessions; it was removed
(L850-L856) once `cadence run` did the same work with one session per request.

## The steps of a lot

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="cycle-run-dark.svg">
  <img alt="The lead picks a lot and launches cadence run: one session writes code and tests in its own copy, the gate runs once, the work is integrated, the lead delivers" src="cycle-run-light.svg">
</picture>

| Step | What happens | Who |
|---|---|---|
| **spec** | For a lot that creates a screen (`screen: page`) or pins down a behaviour (`spec: true`): a mockup and a **sheet** (fields, states, numbered rules), reviewed before any code; [acceptance tests](acceptation.md) are written from it by another session, committed red | a session the lead asks for, reviewed by the `ux-reviewer` (mockup) or `code-reviewer` (sheet) |
| **code** | Test first, then the code, commits citing the lot, in the run's own worktree | a fresh session of `cadence run` |
| **gate** | The project's build and tests; a red goes back to the same session for a correction | the program |
| **review** | Reads the diff against the lot (and the sheet, rule by rule); findings: blocking, major, minor; a case the sheet does not write becomes a [lot of its own](echanges-ia.md) | the `code-reviewer` agent, launched by the lead, who records `raf review` |
| **correction** | If the review is not compliant: a new run on the findings, then a new review | a fresh session of `cadence run` |
| **UX** | For a visible lot: the screen is opened in a real browser, in each state, captured at the widths of `ux.widths` (default 390, 1440, 1920 px) | the `ux-reviewer` agent reports; the verdict is **the human's**, or the lead's with `lead.ux: lead` |
| **done** | The lead re-checks the work, records `raf done`, delivers it | the lead |

Detail: [fonctionnement.md](fonctionnement.md), [spec.md](spec.md).

## The size of a lot

A lot's size decides how it is reviewed, and it is measured on its diff, not guessed from its estimate (L976):

| Size | When | Effect |
|---|---|---|
| **small** | the lot's net diff counts fewer than `review.smallLines` lines (100 by default), no screen, no file under `review.fullPaths` | its review is advised on Sonnet |
| **full** | anything else | its review is advised on Opus |

Tests and changelog fragments are not counted. `quickwin` (⚡, `raf add --quickwin`) flags a small lot by hand;
`cadence session start` lists the ready ones of ≤ 0.25 day or flagged ⚡ (« Gains rapides »). `cadence lead tour` and the end of `cadence run` print the
advice (`revue conseillée : opus — 110 lignes (seuil 100)`). Detail: [config.md](config.md).

## The test gate

After each writing session the program plays the project's own **gate**: the build (`porte.build`), then the tests
(`porte.test`); « the tests pass » is never taken on trust. Three rules:

- **Replayed alone.** With `porte.testReplay` (or a launcher it recognises), a test red in the whole suite is replayed
  alone: green alone means a load failure, not a defect, so no correction.
- **Re-verified at a sha.** `cadence verify --gate --sha <sha>` replays the gate at one commit, in a **throwaway copy**
  (a temporary `git worktree`) when the main tree is not clean at that sha; the `pre-push` asks for its green verdict.
- **A test that reads the plan.** A plan-only commit carries the verdict of the sha below it. A project whose
  tests read `.cadence/raf.yaml` says so with `porte.gate: { readsPlan: true }`, or the push would miss a break.

Detail: [porte.md](porte.md), [deliver.md](deliver.md).

## One worktree per run, and integration

Each run works in its own **worktree** (a second checkout, in its own folder, `cadence/run-<id>` branch), so a run never
edits the files of another, nor your working tree. When its gate is green, the program **integrates** it: it rebases
the branch on the tip of `main`, replays the gate if `main` moved, and fast-forwards `main`; nothing is pushed. A run
holds only the files it touched: two runs on one repository commit side by side, and a commit of yours that touches
none of them goes through. Detail: [cadence run](v2/2026-11-09-cadence-run.md).

## Lead and delivery agent

The **lead** is a Claude Code session (`/cadence:lead`) that drives the runs for you: it reads the state of every project
(`cadence lead tour`), proposes lots, launches the runs, answers or relays each question, has the work reviewed,
**re-verifies** what comes back (git log, tests, build, `raf check`) and delivers. It never codes. The **delivery agent**
(`livreur`) is a subagent given one finished lot: it checks the sha, runs the gate (`cadence verify --gate`), records
`raf done`, pushes (`git push origin <sha>:main`) and delivers, then reports in one line. You decide what matters, and
the UX verdict unless delegated. Detail: [lead.md](lead.md).

## Slots and holds

The machine and your quota are shared: at most **N sessions run at once**: N is the cap (`CADENCE_MAX_SESSIONS` or `--max-sessions`, 2 by default; only lowered by the lead). Each live run occupies a **slot**. A session the lead starts by hand (fix, QA pass) is invisible to the runs, so
the lead declares it: `cadence lead hold <label>` and lifts it with `cadence lead release <label>`: a **hold** takes a
slot. Detail: [lead.md](lead.md#lead-hold-and-release).

**Free slots.** The `créneaux libres : N sur M` figure of `lead tour` and the `cadence-hud` band is M, minus the
unexpired `lead hold`s and the live `cadence run`s; never below 0. A run is live while `en-cours` with a live process
on its lock (L710); a dead run and an expired hold count for nothing. While an engine of lots lives, the band shows its
places by machine instead (L1329, [cadence-hud](cadence-hud.md)). `src/registre/registry.ts` and the band
(`plugins/cadence-hud/hooks/format.ts`) implement it twice; `test/creneaux-libres-contrat-l598.test.ts` plays both.

## Escalation

A lot that resists gets one more try on a stronger model: `cadence run` passes to Fable after two non-compliant reviews
of the lot, or for a third correction pass, unless the lot's cost already passed its ceiling (L971); `--modele` forces
a model. If that is not enough, the lot comes back to the lead, who fixes it, answers, or brings it to you: the
question always reaches a human, never a session. Detail: [cadence run](v2/2026-11-09-cadence-run.md).

## Putting into service and release

Two moments are easy to confuse. **Putting into service** concerns cadence itself: the commands you type must
not run the code a run is rewriting, so they read a separate copy, updated only by `npm run service -- <sha>`, which refuses a sha
not an ancestor of `HEAD` or citing a lot not `done`, unless every commit of that lot is reverted under the sha. A **release** is a published version: `cadence release patch|minor|major` first
stops on the documents to reread, if any, then writes the version files and the changelog and prints the lead's steps (tag, gate, push, CI, publish). Detail: [fonctionnement.md](fonctionnement.md#3-putting-cadence-itself-in-service), [releasing.md](releasing.md).

## Glossary

- **plan**: the file `.cadence/raf.yaml` listing the lots; the single source of truth.
- **lot**: one item of the plan, cited by its commits (`feat(L12): …`).
- **verdict**: a reviewer's recorded opinion on a lot: `raf review` (code), `raf ux` (screen).
- **session**: one fresh Claude Code run, one brief, one job.
- **run**: one `cadence run`: a request, a session in its own worktree, the gate, the integration.
- **wave**: the former `cadence orchestrate` run over several lots, removed in 3.0.0.
- **sheet**: the written spec of a screen or behaviour, numbered rules, each tested.
- **gate**: the build and tests of `porte:`, played after each session of a run and by `cadence verify --gate`, with the replay alone.
- **readsPlan**: `porte.gate` key declaring that a test reads the plan, so plan-only commits are not crossed.
- **worktree**: a second checkout on its own branch, one per run, so runs never share files.
- **integration**: rebasing a run's branch on `main`, replaying the gate if `main` moved, fast-forwarding; no push.
- **tirable**: a *plan* word: a `todo` lot with no open `after` and no shared resource taken.
- **done**: a *plan* status (`raf done`); it does not mean delivered (`cadence deliver`).
- **lead**: the session that drives runs, re-verifies and delivers; never codes.
- **delivery agent**: the `livreur` subagent delivering one finished lot, one-line report.
- **small**: a lot whose diff is under `review.smallLines`, no screen: review advised on Sonnet.
- **full**: any other lot: review advised on Opus.
- **quickwin**: the ⚡ flag, set by hand: small whatever the estimate; `session start` lists them under « Gains rapides ».
- **git hook**: a git script (`pre-commit`, `post-commit`, `pre-push`), all three installed by `raf hook install` (commit the `pre-push` if hooks are tracked). A `pre-push` refuses a push without green gate or review verdict. See [raf.md](raf.md).
- **Claude Code hook**: a command Claude Code runs around a tool call, declared in `hooks/hooks.json`, played by `cadence claude-hook retour|attente|pipe`. See [lead.md](lead.md).
- **plan.onWrite**: no hook of git or Claude Code: the `cadence.yaml` command run after each write of the plan, to refresh derived files. See [raf.md](raf.md).
- **mod hook**: a function hook of the `cadence-hud` mod (`plugins/cadence-hud/hooks/`) that draws the band. See [cadence-hud.md](cadence-hud.md).
- **docs-ok**: one notion, three spellings: the command `raf docs-ok`, the key `docs_ok` of a lot (and `.cadence/docs-ok.yaml` when the plan is read-only), the field `docsOk` in the code. It acknowledges a false doc gap. See [raf.md](raf.md).
- **slot**: one place under the cap of simultaneous sessions.
- **hold**: a slot kept by a session the lead started by hand.
- **escalation**: the passage of a resisting lot's run to a stronger model (Fable), under a cost ceiling.
- **service**: the separate copy of cadence the `PATH` commands read (`npm run service -- <sha>`).
- **release**: a published version, made by `cadence release`.
