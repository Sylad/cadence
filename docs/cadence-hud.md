[← cadence](../README.md)

# cadence-hud

A band above the Claude Code prompt (terminal and desktop app), refreshed every 5 s:

```
ctx ▰▰▰▰▱▱▱▱▱▱  42 % 84k/200k  │  5h  23 % ↻ 2 h 10  │  7j  61 % ↻ 6 j 15 h  │  $1.23  │  fable 410k sonnet 85k  │  ⚙ 2 agents  │  2 cmd
▶ run cadence:L687  en cours  opus 12 min · $1.20  HUD 2.0 (D-1) : la bande ne montre que le travail en cours...
runs cadence run : 1 · créneaux libres : 1 sur 2
```

Context of the session (green / orange / red at 50 and 75 %), the 5-hour and 7-day quota
windows with the time to their reset, the cost of the session and its split per model, the
subagents of this session that work (`running`, `pending`, or `waiting`, held by its background command, a plan's approval or a nested Agent call; an `idle` agent at rest between turns, waiting for a message, is not counted, L802), the background commands in progress (`2 cmd`: Bash run in the background and Monitor, subagents' included, as the app's "background commands" card counts them), one
line per live `cadence run` and the slots line. The band draws no `cadence orchestrate` wave: the waves were retired (L855), each lot is a `cadence run`. A background command counted for more than an hour (a Monitor: see `2 cmd` below), or with no
record of when it started, is no longer shown as running: it moves to a grey `N cmd sans fin
vue` ("end never seen") right after `N cmd`, because its end notification may never have reached
the session. The runs, the lead sessions and the bench are read from disk; no
cadence command is run, and the CLI is not required for those. The band shows **work in progress only** (D-1, after L716, Sylvain's rule of
2026-11-13): context, quotas, cost, agents, commands, `cadence run` runs, lead sessions, slots and the bench run in progress. It never draws
the **progress of the plans**, whether the lots panel is open or closed: the bars are in the lots panel, beside each project of its project order
(see [The lots panel](#the-lots-panel-hud-lots-l401), « Reordering the projects »), and nowhere else. Until then the band drew one line per project, then (L716) compact cells several
to a line, which the desktop app's narrow band (about 95 columns, proportional font) shifted and cut.
**Can I close? (L802, D-30).** The band answers it on one line, under the work in progress: `✓ rien ne tourne : tu peux fermer` (green), or
`▶ tourne encore : 1 run · 2 agents · 1 cmd` naming what lives — this session while it works (`cette session`), `cadence run`s (L1193: those the slots
line counts **and** those shown held by a live process, one per id: the answer never says less than `runs cadence run : N` above it), the runs of the lot
engine on all its machines (`5 runs du moteur (dark-blue 2, mini-blue 3)`, read without ssh by the collector part `hooks/moteur.ts` from its state `moteur/etat.json`
**and** (review of 17-12) from the journal of the engine that really launches the runs, `scripts/moteur-lots.sh`: `.cadence/moteur.log`, the first found
going up from the session folder (`CADENCE_HUD_JOURNAL` names another). A `LANCÉ <machine> <projet>:<lot>` line under 12 h old is a run until a later
line of the same machine (case ignored) and `projet:lot` closes it: `FINI`, `A_REVOIR`, `INTÉGRÉ`, `RELANCE`, `QUESTION` (the run waits), `VIDE`, `ARRÊTÉ`,
with or without a suffix (`INTÉGRÉ-AUTO`). `RÉPONDU` opens it again, 12 h from the answer (second review of 17-12: the lead's answer restarts the run with
no new `LANCÉ`; on 16-12 a run of 40 min was missed that way); any other word leaves the run as it is (counted too long, never too little). A last line
without its newline is left for the next pass.
Minus those already counted as runs here (this machine, same lot, a clone named after the project such as `.bb-cadence-L1193`; an unknown name counts twice,
never zero times); dated, `état d'il y a 40 min`, when the source that gives runs (the state, the journal, the older of the two when both do) is older
than 15 min; a journal that does not read is an unreadable state),
its live throwaway reviews (`1 revue du moteur`), the engine itself
(`moteur`: a pass holds its lock, an integration runs, or its `moteur-boucle` loop or a `moteur-lots` pass is alive), subagents that work, background commands in progress
(`1 cmd`) and Monitors apart (`1 moniteur`), unexpired lead sessions, the bench run in progress. An engine state that does not read, or a collector that
fails, never gives the green line: `? état du moteur illisible : …`, `? collecteur en échec : …`. Nothing else holds the session: a finished
run, an expired hold nothing alive carries, a command with no end seen (named beside the green line: `(1 cmd sans fin vue : /hud cmd)`), except a
persistent Monitor gone silent, which gives `? 1 moniteur muet depuis plus de 6 h : vivant ou fin non vue, on ne sait pas (/hud cmd)`. The case of 16-12
(`✓ rien ne tourne` under `runs cadence run : 2` while 7 engine runs and a Monitor lived) is replayed by `tests/hud-fermer-l1193.test.tsx`,
`test/hud-moteur-l1193.test.ts` and `test/hud-journal-moteur-l1193.test.ts` (the counting itself: `hooks/fermer.ts`). **Delegated runs (L1120).** The runs started by hand on another machine (`dark-blue.sh`, `mini-blue-run.sh`, outside the engine) are read
from what each machine of the `moteur:` key last showed, kept by every draw (`cadence suivant`, the tour, the engine) in
`<CADENCE_HOME>/moteur/runs-vus/` (`src/lead/finis-vus.ts`): the newest reading by the time its reading started, never the last file written, an
unreadable file letting the one before decide. A run still in progress at that reading counts, under 12 h old, once only (not if the state, the journal
or a live run here already has it), and not when the journal or the engine state closed it after the reading (the same minute included). Each
machine's runs are named on a line of their own, above the answer: `▶ sur dark-blue : cadence:L997 · cadence:L1002`. On 09-12 the band said
`✓ rien ne tourne` while L1003, L997 and L1002 ran on mini-blue and dark-blue. Replayed by `test/hud-releves-l1120.test.ts` and
`tests/hud-ailleurs-l1120.test.tsx`. Since the review of L1120, the band also reads the machines of `hud.machines` itself, panel closed, every
60 s ([machines panel](#the-machines-panel-hud-machines-l996)): a reading under 15 min old adds its
live runs (same run id, or same machine, project and lot: counted once, so a sub-task `Q4/accueil-4` is not counted under its lot and again under its id) and
replaces a run taken from the draws' readings only when it lists that very run (same id; without an id in the reading, same lot in the same named
project) and is not older than the reading. A reading of `hud.machines` taken before the draw, or by a command that reads another repository only, erases
nothing: the run stays until a draw or its 12 h retire it (counted too long, never too little). Without `hud.machines` in `cadence.yaml` the band reads no
other machine: a run started there by hand is seen only at the next draw (declare each machine, its command printing `# <repository>` before each list); a machine it could not read (unreachable, not read yet, reading too old) gives
`? machine non lue : mini-blue (…) : rien ne tourne ici, on ne sait pas ce qui y tourne`, never green. A run waiting on a question is not counted
(it is closable). The names of `hud.machines` must be those of the `moteur:` key. Not seen: the Monitors of other Claude sessions, and a run started by hand since the last draw. What no longer runs comes **under** that line, grey and indented: the finished runs on one line
grouped by state (`  ne tourne plus : interrompu eywa:TYPO-1 ×2 · intégré eywa:TYPO-1`), then the forgotten holds. The case of 20-11 (one live run, three
finished ones listed as its equals, `créneaux libres : 4 sur 5` under a cap of 3, `session du lead échue : ux-L32` for a session that no longer ran) is
replayed by `tests/hud-fermer-l802.test.tsx`, state by state.

**A held repository (L956, D-49).** Right above that line, one orange `⏸` line per repository that a publication or the bench holds, in the words of
`cadence lead tour`: `⏸ cadence tenu par la publication 2.0.21 (depuis 15:19, porte a1b2c3d) · bloqué : aucun run neuf · en cours : run r1 (L12),
cadence verify --gate a1b2c3d`, or `⏸ cadence tenu par le banc <id> (depuis 13:11, juges) · bloqué : aucun run neuf` (Paris time). The collector reads
the open publications in `<CADENCE_HOME>/publications/` (marked by `cadence release`, moved by `cadence verify --gate`, see
[lead tour](lead.md#lead-tour)): a mark is left out 6 h after its last step, or once the tag `v<version>` is in a remote-tracking branch (one `git
branch -r --contains`, run only while a mark exists); with it, the live runs of that repository and what holds its `.git/cadence/tenu/` besides
runs (a gate). The bench comes from `en-cours.json`, read only while its pass lives. On 29-11 cadence stayed 35 min without a run during the
publication of 2.0.20 and the band said nothing. Tested by `tests/hud.test.tsx` and `test/depot-tenu-publication-l956.test.ts` (the collector on real marks).

**The day's counter (L1186, D-69).** Between the `⏸` lines and « Can I close? », one grey line: `aujourd'hui, en lots : livrés au plan 2 ·
clos au plan 5 · poussés sur le distant 4 · en correction 1 · conformes en attente de push : 2`, the line of [`cadence lead jour <session folder> --json`](lead.md#lead-jour) taken as is,
so the band, the CLI and the [machine room](salle.md) give the same numbers. It is a deliberate exception to D-1 (work in progress only). The
command reads every plan and runs two `git log` per project, so it runs at most once a minute and never twice at once. A reading that
arrives after the session changed folder is dropped. A failed reading keeps the line of the same day with ` · lu à HH:MM`, the time of the
last good one. A line from another folder or from yesterday is never shown. Without the line (cadence missing, or a version without
`lead jour`) the band shows nothing. Tested by `tests/jour-l1186.test.tsx`.

The **sessions of the lead** (L276) — the ones started by hand and declared with `cadence lead hold <label>` — are drawn
under the runs: the slots line and one line per session (label, age, time left):

```
sessions du lead : 1 · créneaux libres : 2 sur 3
  correctif-L12  depuis 4 min · reste 56 min
```

A live `cadence run` (L710) adds `runs cadence run : 1 · ` in front and is subtracted, and prints the line alone too (it no longer names the runs: each has its
own line above, L687); with no held session nor run, nothing. The free slots are the cap minus the lead sessions minus the live runs, never below zero; waves
no longer count (L855: none runs, the registry stopped counting them in L853). The figure is the formula written once in
[concepts.md](concepts.md#slots-and-holds); `test/creneaux-libres-contrat-l598.test.ts` plays the band's `freeSlots` (fed by the collector) and the registry's on
the same registry (caps, repositories, a dead process, a hold, an expired hold) and compares them (L598). A session whose
time limit has run out stops counting in the slots but is not dropped (L278). A hold carries no process, so the band says it alive only when it names
something it sees alive (L802): a working subagent of this session whose name is or cites the label, or a live run whose id or lot the label cites — for a further lot of a run
(`--avec`, L1346), only when the label also names the run's repository folder, or ends with that lot and has no `project:` prefix (`revue-L304-other` and
`other:L304` are another project's L304). Then the
red row stays with the work in progress, `⚠ session du lead échue : correctif-B28  depuis 5 h 00 · échue depuis 2 h 10 · tourne encore`; otherwise it is a
forgotten reservation, written grey under the history: `réservation échue, rien ne tourne : correctif-B28  échue depuis 2 h 10 · cadence lead release correctif-B28`.
Either stays until `cadence lead release <label>` or a renewed `lead hold`. They are read from disk (`holds/` of the cadence home).

**The cap applied (L802).** `M` of `sur M` is the cap in force: `CADENCE_MAX_SESSIONS` (2 by default) lowered by the cap the lead set with
[`cadence lead plafond <n>`](lead.md#lead-plafond) (`plafond-lead.json` of the cadence home), never raised. When the lead holds itself below the setting the
line says so: `créneaux libres : 1 sur 3 (plafond du lead, réglage 5)`. `test/plafond-lead-l802.test.ts` plays the real collector on that file.

**The places of the engine (L1329, D-143).** While an engine of lots lives (its pass or its loop runs), the slots of this machine alone say little: on 31-12
seven runs flew on three machines and the band said `2 sur 5`. The line then gives the places of the engine, machine by machine:

```
places du moteur relevées à 9 h 33, avant ses lancements : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2
```

Taken and total are what the engine itself noted in `.cadence/places-releve.tsv` next to its log: the record the [machine room](salle.md) reads by the
same rules (last whole line of each machine). The engine notes a machine before it launches runs there, and the line says so: the runs the band names may
be newer than the count, which follows at the next pass. The header gives the time of the latest line, with its day when that is not today (a suspended
engine, or one outside its hours, writes no line: `relevées le 30-12 à 19 h 58`); a machine noted at any other minute carries its own:
`mini-blue 2 sur 2 (à 9 h 22)`. The live `cadence run`s of this machine and the lead's sessions follow when there are some. An engine without a readable record keeps the slots line, which says what it covers:
`créneaux libres : 2 sur 5 (cette machine seule ; pas de relevé des places du moteur)`. The band does not read
the places of a `moteur:` key ([moteur.md](moteur.md)); the room does. Without an engine nothing changes. Tested by
`tests/places-moteur-l1329.test.tsx` and `test/hud-places-moteur-l1329.test.ts` (the real collector, against the room's reader).

**The `cadence run`s and their state (L687, D-1).** Above the slots line, one aligned line per **live** run (L802: a finished run goes to the grey history line, see « Can I close? »): `▶ run cadence:L687  en cours  opus 12 min · $1.20  HUD 2.0 (D-1) : …`
— repository (the main one for a run started in a worktree, L1139) and lot (the run id without a lot; `cadence:L687 + 2` for a run that carries two more lots, `--avec`, L1346), its state, then for a live run the model and the time since it started (`attend le quota · reprise 14:05`
while it waits for the quota), for a finished one how long ago it ended, then its cost, and the first line of its request without the lot id. The states are those of
`cadence run --liste`: `en cours`, `interrompu` (state `en-cours` with no live process on its lock), `question`, `quota`, `sans commit`, `échec`, `conflit`, `porte rouge`,
`sans porte`, `intégration refusée`, `intégré`; accent colour while it plays, green once integrated, orange when it waits for a gesture, red when it failed. Shown: every run
whose lock a live process holds (playing or waiting for the quota, `▶`), a run integrated less than 30 min ago, any other run whose state was written less than 12 h ago;
live runs only, at most 4 lines then `… +N runs`; the others are counted by state on the history line. The collector reads the state files (`.cadence-run/<repository>-<id>.json`, with their `.verrou`) in the `.cadence-run`
folder of the session's folder and of its parent (where `cadence run` writes them, next to the repository) and in the folder of each run registered for a slot. Tested by
`tests/hud2-l687.test.tsx` and `test/hud-runs-l687.test.ts` (the real collector on states and locks written by `v2/src/verrou.ts`).

**No repetition between the band and the lots panel (L687, L716).** While the lots panel (`/hud lots`) is open, the band drops what the panel shows: the lots in
progress of each project (the tree) and the bench history (the panel's `Banc` block, so `banc ✓ …` / `banc ✗ …` leave the band). The line of the bench run in progress
(`banc ⟳ …`) stays in the band, which alone draws it (L716). The progress of the projects is never in the band (D-1, after L716). Closed, the band shows the bench
line again (at the next refresh when the panel is closed by its own cross). Tested by `tests/hud2-l687.test.tsx` and `tests/hud2-l716.test.tsx` (thirteen projects,
95 and 200 columns, panel open and closed, terminal and desktop: no bar, no project name in the band).

The progress bar of a project is in the lots panel. The bar is lots done over lots done + in progress + to do (dropped and recurring lots left out); it is followed by
`done/total` and the project's open lots (`▮▮▮▮▮▮▮▮▮▯ 682/697  15 lots non clos`). The source is
`cadence lead tour <folder> --json --panneau` (L1164: only the fields the panel reads, without the drift check, under a second on sixteen projects where the full
tour took 32 s; a `cadence` older than `--panneau` is asked again with `--json` alone; time limit 60 s, shared with the cadence panel), run in the session's launch folder (L855: no wave folder any more), read again every minute and whenever a plan changes, but only
while the panel is open (L719: closed panel, nothing uses it; opening the panel or `/hud lots <project>` reads it at once); without
`cadence` on the PATH, the panel says so.

Install it as a plugin from the same marketplace:

```
/plugin marketplace add Sylad/cadence
/plugin install cadence-hud@cadence
```

`/hud` hides or shows the band. `/hud cmd` lists the background commands being counted (id, tool,
origin `session` or `agent <id>`, age, name; `(sans fin vue)` on the ones above). `/hud lots` opens or closes the lots panel;
`/hud lots <project>` folds or unfolds that project in the panel. `/hud projets` no longer folds anything (the band has no project list since D-1, after L716):
it says the progress is in the lots panel. `/hud machines` opens or closes the [machines panel](#the-machines-panel-hud-machines-l996). `/hud panneau` opens or closes the [cadence panel](#the-cadence-panel-hud-panneau-l888). Any other argument answers `argument inconnu : … (attendu : cmd, lots, machines, panneau)` and leaves the band as it is.

### The cells of the band

**Thresholds and colours.** `ctx` is green below 50 %, orange up to 75 %, red beyond. `5h` and `7j` change colour at 60 % and 85 % of
the quota window, and the reset time is given in days beyond 24 h. The progress bar of a project (lots panel) is coloured by the share of lots
done (L152): full cells red below 33 %, orange below 66 %, green beyond, empty cells grey; its thresholds are its own, not those of the
consumption.

**`fable 410k sonnet 85k`.** The consumption **per model** of the session, the dearest first: tokens processed (input + output + cache),
on 40 characters at most (the rest is cut with `...`). It is fed at the end of every turn (main loop and subagents): the tokens are those
the API reported for the model that answered; the order comes from the cost share of each model (what the total of `/cost` gained since
the previous end of turn; approximate when two turns end together), which is not displayed. The quota windows stay those the API returns,
which publishes none per model.

**`2 cmd`.** The **background commands** of the session, the ones of the window's "background commands" card: Bash started in the
background (`run_in_background`, Ctrl+B, timeout reached) and Monitor, subagents' included (bar the case below). The mod follows them from
their launch (the result of the tool call) and removes them at the task's end notification (completed, failed, stopped, or the expiry of a
Monitor, `[Monitor expired …]`) or at a `TaskStop`; it shows nothing at zero, and it drops with the agent counter when the window is narrow. A
command started by a subagent is removed when that subagent ends (its own end notification goes to the subagent, never to the session). The
session, and a hot reload of the mod, start from zero commands: a command started before the mod was loaded, or whose notification never
arrives, is not seen, since the counter only goes up at the launches it saw. A command started by a synchronous subagent
(`backgroundEndsWithFinalResponse: true` in the result) is not counted either: it ends with the subagent's final response, not at a
notification. Three safety nets complete the ends it saw: an owning subagent that `$.agent.list()` gives as finished (or no longer lists)
takes its commands with it even when its end notice did not go through the session (the list is read after the collector, so that a subagent
started during the wait is not taken for a vanished one); a `TaskStop` removes the task even when its result does not name it (the
`task_id` / `shell_id` of the call is the fallback); a command with no end seen for **more than an hour** (or whose record is missing, so
its age is unknown) is no longer counted as running (orange): the band writes it apart, in grey, right after `N cmd`: `1 cmd sans fin vue`.
L1193: a Monitor is not held to the hour. A persistent one (`persistent: true` in the call or its result) runs until its end is seen as long as it
gives a sign of life (its birth, or one of its events, a `task-notification` naming it) at least every 6 h (`PERSISTENT_SILENCE_MS`, review of 17-12: a
lost end notice no longer keeps `1 moniteur` until the session restarts; it turns `sans fin vue`). Second review of 17-12: it may also still be alive
(a tail on a quiet log), so when nothing else runs the band says neither `1 moniteur` nor the green line but `? 1 moniteur muet depuis plus de 6 h :
vivant ou fin non vue, on ne sait pas (/hud cmd)`, and `/hud cmd` marks it `(sans fin vue : persistant muet depuis plus de 6 h, peut-être vivant)`;
one with a timeout (`timeoutMs` of the result, else `timeout_ms` of the call) runs until it expires, plus one minute for its `[Monitor expired …]`
notice, then has no end seen.

**No wave table (L855).** The band no longer draws `cadence orchestrate` waves: the waves were retired (R6, L855) and the collector no longer
reads them. Each lot is played by a `cadence run`, which has its own line (see « The `cadence run`s and their state » above).

**A narrow window.** The first line does not wrap: its segments drop by priority until it fits the width — first the agents' names, then
the reset times, then the per-model consumption, the cost, the agent and command counters, and the quota windows go last; the context always
stays. Once the line fits, the dropped segments that fit in the room left come back, the most useful first: a big segment (the models) that
does not fit does not deprive the line of the small ones that do (the reset times). The width is measured in terminal cells, by default for
the worst case: `▰ ▱ ⚙ │ ↻` (ambiguous width) count for 2, so the line also fits a terminal set to *ambiguous width = 2*, at the price of
dropping a segment a little sooner in a width-1 terminal such as the desktop app (the gauge and the separators count 14 cells less there). To
measure at your terminal's width, set `CADENCE_HUD_AMBIGUOUS=1` (or `2`, the default; any other value means 2) in Claude Code's environment,
for instance in the `env` block of `~/.claude/settings.json`; the mod does not detect the terminal. These are the only non-ASCII
characters of that line: the separators (` | `), the ellipses (`...`), the unknown values (`-`) and the spending-limit label (`EUR`, not
`€`) are ASCII, with no width table to maintain. Only the agents' and models' names, taken as they are, can still bring in an ambiguous
character.

**Where the data comes from, and the file the band writes.** The `cadence run`s, the lead sessions, the cap and the bench are read from disk
(`.cadence-run/`, the `runs/`, `holds/` and `plafond-lead.json` of the cadence home) by the Python script of `hooks/collect.ts`; no cadence
command is run for them. The collector no longer reads waves (`~/.cadence/orchestrate/waves/`, `.cadence/runs/`) since L855: none runs, and
the waves an older collector would still return are ignored. Only the lots and cadence panels call `cadence lead tour --json --panneau` (the `@sylad/cadence` CLI on
the PATH, optional); a `cadence` that is absent or fails keeps the last table read, with no error message in the band.

The band also **writes a file**, so it is not read-only: at every refresh, that is every 5 s, a `python3` writes the context of the session to
`~/.cadence/orchestrate/hud-context/<session id>.json` (`session`, `cwd` = the session's folder, `percent`, `tokens`, `window`, `at`; atomic
write, one file PER session). It is what `cadence session context` reads: the lead session does not see the band, which is only a
rendering, and the `lead` skill compares this context with its token threshold (`lead.contextThreshold`) to chain on without the human. The
command reads by default the file of ITS session, the one the `CLAUDE_CODE_SESSION_ID` variable names (set by Claude Code in the environment
of its Bash commands, same value as the file name); `--session <id>` wins. The current folder is only used when the variable is absent AND a
single session publishes for that folder; with two sessions in the same folder (they alternate, "the latest" would sometimes be the other's),
it exits with code 2 and asks for `--session`. With no band loaded in that session, or with a figure older than 2 min, the command exits with
code 2 and the lead does not chain on: **disabling or changing this mod therefore cuts the lead's chaining**. Files older than 24 h are
ignored and deleted when the command reads, with the `<session id>.lock` the writer takes beside them.

**The band re-arms itself (L1223, issue #86).** On 17-12 the mod stopped publishing after a compaction in the desktop app (2 h 37 without
a file, `/hud` unknown) until `/reload-plugins`: a `$.clock.every` ends for good when one of its periods is refused. The mod now re-arms
(a new timer, `/hud` registered again, an immediate refresh) after every compaction, and at the first prompt, end of turn or tool call when
no refresh has completed for 30 s — once per 30 s at most, so a cause that persists does not re-register `/hud` at every event. A refresh
in flight for more than 20 s (a call that never answers) no longer holds back the next one; the one that takes over makes it void, so its
late answer writes neither the file nor the band. The writer takes a lock per session and never replaces the file with an older figure,
unless the file is dated more than a minute ahead of the clock (a clock that went back). When the figure is stale all the same,
`cadence session context` says so, `module cadence-hud muet depuis N s → /reload-plugins`, rather than « at the threshold »
([session](session.md)).

It writes a second file, for `cadence lead tour` (L700): `~/.cadence/orchestrate/hud-quota.json` (`window`, `percent`, `resetsAt`, `at`), the
weekly window that Claude Code gives the band, one file for the account since the weekly limit is the account's and blocks every model.
`window` names that window (`seven_day`, L1064): readers (lead tour, dashboards) read it and never guess it from the time left before the
reset. Several sessions write the same file, under a lock: an incomplete reading (no window, percent or readable reset) is never written; a
reset at least 1 h later replaces the file (next week) and an earlier one is refused (last week, arriving late); within 1 h it is the same
window, and the file keeps the highest percent (with the time it was read), and the latest reset, whatever the order of arrival: the quota
is never underestimated, nor declared stale before its reset.
The tour prints it on one line, `quota hebdo : 45 % · remise à zéro dans 1 j 16 h`, with a `⚠` beyond 80 %, the age of a reading older
than 15 min, `relevé périmé` once the reset time has passed, and `inconnu` without a file, or with a reading that has no window or another one: the lead does not start a costly bench near the limit.

### The lots panel (`/hud lots`, L401)

`/hud lots` opens a **panel**, beside the conversation (inline above the prompt on the main screen); the same command closes it. It is never opened on its own, and the command opens it whatever the width of the window, Claude placing it; when Claude cannot place it, the command answers `panneau des lots non placé : <reason>` and nothing opens. For each project of the folder (the order of `priority:`) it draws the open lots as a tree, with their state and their `after:` links. The title line ends with the versions (L1171, D-67): the mod's (its `plugin.json`, read once per session), then the `cadence` of the `PATH` (`cadence --version`) and the short sha of the release in service (`~/.local/share/cadence/service`), read again with each tour; `(hors service)` when the `cadence` of the `PATH` is not the one in service, `?` for what could not be read (a failed reading leaves no older value):

```
Lots  glisser un lot, ou Alt+↑ / Alt+↓  lu à 15:52  cadence-hud 0.9.1 · cadence 3.2.1 (a1b2c3d)
▾ cadence  7 lots non clos
 ▾L401        Panneau des lots (mod cadence-hud, Pane)  2 sous-lots  ▶ en cours
  ├ L401/2    Écrire le panneau et son rafraîchissement      ▶ en cours
  └ L401/3    Test du rendu (claude plugin test) et doc      ○ à faire
  L402        Réordonner par glisser-déposer  after: L400 L401   ⊘ bloqué
▾ ol  1 lot non clos
  L80         Calendrier des matchs                          ⟳ relit
/hud lots pour fermer
```

Each project name is a button (L409): a click, or Enter once it has the focus (click in the panel, or ctrl+x then tab), folds the project to one line (`▸ maritime  159 lots non clos · 3 en cours`, the name, the open lots and those in progress) or opens it again (`▾`). `/hud lots <project>` does the same from the keyboard (`projet inconnu : … (projets : …)` for a name that is not in the panel). A project with more than 20 open lots (native sub-tasks not counted) is folded until you choose; your choice wins over that default either way, and it is kept between two openings of the panel and between sessions (the plugin's `$.store`, key `lotsFolds`). A folded project that is shown is not counted in `… +N lots de plus`, and when the panel is short it keeps its line even after the cut (the open lots before it give way); if there are more folded projects than the panel has room for, the ones left out are counted there with their open lots. A project the tour could not read has no button.

Inside a project the lots are ordered (L410): those in progress first (`doing`), then the free ones (no open `after:`), then the rest (blocked by an open `after:`), the order of the plan kept within each group. A sub-lot stays under its parent, and a parent with a sub-lot in progress rises with it (that sub-lot before its siblings).

A project shows at most 5 lots (L411), the first ones in the order above (so those in progress first); a lot and its sub-lots count for one, and the project's count (`12 lots non clos`) stays whole. Past 5, a `+ N lots` button (`N`: the lots left out) opens the rest of the project, and turns into `moins`, which closes it again. A lot that has sub-lots (a sub-lot of a plan, or native sub-tasks) shows `▸` (closed) or `▾` (open) glued to its id, in the last cell of its indent and their count after its title (`2 sous-lots`); it is closed by default and a click opens or closes it, at any depth (where the panel is drawn by a `Client` region — terminal and desktop, see Reordering below — the click is on its `▸`/`▾` cell, or Enter on the selected row: the id itself selects the row for a drag). Both choices are kept between two openings of the panel and between sessions (the plugin's `$.store`, key `lotsViews`); a folded project (L409) shows neither lots nor button. `… +N lots de plus`, when the panel is short, counts lots only, never these buttons; when the panel is short, the button of the project being cut keeps its line (like a folded project) and the lots give way, so `moins` is always there to close the rest, and the lots hidden behind a button that is cut with its project are counted in `… +N`.

**Ready, delivered, closed (L592).** Since L855 no wave runs and the collector no longer reads the waves: these three lines are no longer drawn, and L980 removed the code that drew them (a lot closed in the plan has no row in the panel). What follows describes them as they were. Each project folded three kinds of lots into at most three lines, in this order, under the lots in progress and the free lots (after the `+ N lots` button if there is one): `prêts : K`, `livrés : N`, `clos non livrés : M`. *Ready* was an open lot of the plan, not a sub-task nor a sub-lot, without sub-lots, that a live wave marked `ready` (it counted in `N lots non clos`); a `ready` lot that had sub-lots, or any other wave status, stayed a lot row. *Delivered* and *closed* were the lots of a shown wave whose id is in the tour's `closed` of that project (the plan wins over the wave status): delivered when the plan carries `delivered: true`, closed and not delivered otherwise (the words of the delivery block); their title was the wave's (empty when the wave gave none) and they did not count in `N lots non clos`, so a project with only delivered lots stayed empty. Each line is a button over the whole line (`▸` / `▾` included) kept in `lotsViews` under `prets:<project>`, `livres:<project>` or `clos:<project>`; folded by default, unfolded it shows one lot per row (id, title, `✔ prêt`, `✔ livré` or `✔ clos`) without the strip, and the id column is sized for the longest id shown, unfolded rows included. The « L5… » seen for L584 on 2026-11-04 did not come from that width (already the maximum) but from a box of *fixed* width in cells: a cell is the surface's monospace metric while the desktop app's font is proportional, so « L584 » overflowed its four cells and `truncate-end` cut it. The id and state columns of the panel rows and the id, status and detail columns of the band's wave rows are now boxes of a **minimum** width (`minWidth`, never `width`): nothing changes on the terminal, and elsewhere the box grows by the missing fraction instead of cutting the id. When the height runs short the three lines keep their place like the `+ N lots` button (right after the last kept lot row, before `… +N lots de plus`); the rows of an unfolded line are cut with the lots and counted in `… +N`.

**Reordering (L402).** Drag a lot onto another lot of the same project and of the same display group (or a sub-task onto another sub-task of its lot, same group): press on the row, move with the button held, release. While you drag, the row you started from shows `●` and the row under the pointer shows where it will land, `⇡` (before it) or `⇣` (after it), or a red `⊘` when it belongs to another parent or to another display group (L410) and the drop will be refused. The keyboard does the same wherever the panel is drawn by a `Client` region (terminal and desktop app): click a row (or press ↑ / ↓ once the panel has the focus), then **Alt**+↑ / **Alt**+↓ moves the selected lot before its previous sibling / after its next one. Only the rows the panel shows take part (L411): a lot hidden behind `+ N lots`, or the sub-lots of a closed lot, are not rows, so they are never a target — Alt+↓ on the fifth lot, the last row before the `+ N lots` button, moves nothing, like Alt+↓ on the last row of a project; open the rest (or the lot) first, and the drop runs `raf move` as usual. The `+ N lots` / `moins` button sits outside the `Client` region, after the project's rows. The drop runs `raf move <id> --before|--after <id>` ([raf move](raf.md)) in the project folder, then the panel reads the plans again and says, under the title, `✔ L13 placé avant L10 — le plan est modifié, à commiter (raf move ne commite pas)` — or `… le plan est modifié (dossier hors dépôt git : rien à commiter)` when the project folder is not in a git repository (`git rev-parse --is-inside-work-tree`, L687; a `git` that does not answer keeps the advice): the panel never commits, the plan file is yours to commit. Everything is relative to what the panel shows, in the L410 order, not to the order of the plan: the row you drop on, and the "previous" and "next" sibling of Alt+↑ / Alt+↓, are the ones displayed around the lot, and `raf move` is given that lot as its target. **A lot is reordered only inside its display group** (L410: in progress, free, blocked): dropping a lot on a lot of another group is refused, `raf` is not called and nothing moves. While you drag, the row under the pointer shows the red `⊘` (as for another parent), and on release the panel says why, by group: `✖ L411 est en cours : un lot libre se range parmi les libres` (the words: `en cours` / `libre` / `bloqué`; the lot is named by what it is, `un lot` or `une sous-tâche`). A parent with an in-progress sub-lot is shown with the lots in progress, so it counts as one of them. Alt+↑ / Alt+↓ toward a displayed neighbour of another group gets the same refusal; at the edge of the displayed rows (or before the `+ N lots` button) nothing happens. (Case that led to this: plan L402 L403 L407 L411, L403 free dropped on L411 in progress moved L403 below L407 and hid it behind `+ 11 lots`.) Inside a group the screen follows the plan, so a gesture that goes through always shows: the lot moves where you dropped it. A drop that would leave the order of the group as it is — the lot is already right before (or after) the target among the lots of its group — runs nothing and says `• L10 est déjà avant L13 dans le plan : rien à déplacer`; no gesture of the panel leads there (the screen follows the plan inside a group), the check guards a request the drawing did not make. The same holds between the sub-tasks of a lot. The `déjà` check is made on the table the panel last read: from a successful `raf move` until the end of a re-reading started *after* it (`cadence lead tour` takes several seconds; a reading already in flight read the old plan, so another one follows it) the table is held stale: no `déjà` short-circuit, `raf move` runs and decides (the group refusal stays: it depends on the states, not on the order). A refusal is written under the title with its reason and nothing moves: a plan kept by another tool (`plan en lecture seule : … — le modifier avec l'outil du projet`, the message does not name that tool's command: `raf` does not know it, so look in the project), an archived lot, different parents (`L402 et L401/2 n'ont pas le même parent …`) or different display groups (`L411 est en cours : …`), the last two checked before `raf` runs; `raf` missing from the `PATH` says so. On a surface with no `Client` region (mobile, editor) the panel stays read-only (`lecture seule` in its title).

**Reordering the projects (L449).** Above the tree, `ordre des projets (priority:) — glisser, ou Alt+↑ / Alt+↓` and one row per project, in the order of `priority:`: the name (in a `Box` of fixed width, the longest name's: the desktop app's font is proportional, so padding with spaces would align nothing; L495), then its progress bar, coloured by the share of lots done, `done/total` and its open lots (`▮▮▮▮▮▮▮▮▮▯ 682/697  15 lots non clos`; L481, back since D-1 after L716: the band never shows it); when the panel is too short for this region (a long plan, thirteen projects in a 50-row terminal), each project's line of the tree carries the bar instead (`▾ cadence  ▮▮▮▮▮▮▮▮▮▯ 682/697 · 15 lots non clos`), never both; `illisible` for a project the tour could not read. It is drawn only where the lots can be reordered (a `Client` region: terminal and desktop app), when the folder has two projects or more, and when the panel is tall enough (L1171, D-65): the region comes after the tree's own need and before the detail of the deliveries and the bench (folded to one line each for it), the decisions keeping their size, and only if the tree keeps every lot in progress and, when it has lots, at least one of them (an unfolded project does not lose its lots to it), and if no project the person unfolded loses to it the lot it shows without it (L1205: unfolding a project never makes it disappear). Without the region, every project of the tour has its line in the tree, a finished project (all its lots closed) included: `cadence  ▮▮▮▮▮▮▮▮▮▮ 697/697 · tous clos`, its line taken right after the lots in progress; a project whose lots do not fit keeps its line and bar too, its lots counted in `… +N lots de plus` (L1205); the labels sit in a box as wide as the longest one plus two cells, so every bar starts at the same column, on the order rows as on the tree's. Drag a project onto another (`●` the row you hold, `⇡` / `⇣` where it will land) or click it and press **Alt**+↑ / **Alt**+↓ (↑ / ↓ alone select): the drop runs `cadence lead priority <project> --before|--after <project> <folder>` ([lead priority](lead.md#lead-priority)), which rewrites the `priority:` list of the `cadence.yaml` of the parent folder, comments kept; the panel then reads the plans again and says under the title `✔ ol placé avant cadence — priority: du cadence.yaml est modifiée, à commiter`, or `(dossier hors dépôt git : rien à commiter)` when the folder is not in a git repository — the usual case of a parent folder of projects (L687). This order is the one of the tour, of `cadence suivant` and of the panel itself. The panel never commits. A refusal is written under the title with its reason (`✖ /dev/cadence.yaml illisible : …`, a `priority:` that is not a list) and nothing is written; `cadence` missing from the `PATH` says so; a project already at that place says `• … est déjà avant …`. The error row `cadence.yaml` that the tour adds for an unreadable file is not a project and cannot be moved or targeted.

States: `◌ en sommeil` (doing in the plan with no live `cadence run`: nothing is running, L659), `⟳ run` (a live `cadence run` plays the lot, `⏸ run en quota` while it waits for the quota; L687), `○ libre` (todo, no open `after:`), `⊘ bloqué` (todo, an `after:` is still open); until 3.0.0 a lot in a wave took the wave's state and words, as the band wrote them, and since L855 the panel draws none of them (`… en attente`, `⟳ implémente`, `⟳ relit`, `⟳ corrige`, `? QUESTION`, `✔ prêt`, `↩ rendu`, `✖ échec`, `⏸ suspendu`). In a native plan the sub-tasks of an open lot (`L401/2`) are its sub-lots (`├`/`└`); they only read `▶ en cours` or `○ à faire`, and are not counted in the project's `N lots non clos`. A lot carrying `parent:` (a sub-lot laid flat by `raf add --under`, L465, or the field of a plan kept by another tool) is shown under its parent and counted in `N lots non clos`: it is a lot of its own, not a sub-task. An `after:` id that is closed or unknown is struck through and blocks nothing. A project the tour could not read shows `illisible : <error>`; the others stay.

Before the first reading the panel says `Lecture des plans…`; if `cadence lead tour` gives no table it says why (L1164): `Lots illisibles : cadence lead tour, <cause>. Nouvelle lecture dans une minute.`, the cause being `pas de réponse en 60 s` (the time limit), `lancement impossible : …` (the command did not start), `code N : <last stderr line>` or `sortie illisible`; a failed re-reading keeps the last table, still dated, and the header says `lu à HH:MM · relecture en échec`; a `cadence` too old to give the `lots` field says `Lots indisponibles : cadence est trop ancien, mettez-le à jour.`; with no open lot in any project of the folder, `Aucun lot non clos dans les projets de ce dossier.`; with open lots but no room to show one, `Pas la place de montrer un lot : agrandir le panneau.` (in red, L712), with the count of lots in progress when there are some: `Pas la place de montrer un lot (+3 lots en cours non affichés) : agrandir le panneau.`, of the finished projects without their line (`+2 projets tous clos non affichés`, L1171), and, without the project order, of the projects with open lots or unreadable whose line did not fit (`+1 projet ouvert non affiché`, `+1 projet illisible non affiché`, L1119); the finished projects' lines that fit stay above it, the message taking the place of the line that counts what is missing (L1205); with no open lot, the lines of the finished projects come first and `Aucun lot non clos…` under them. A tree taller than the panel ends with one line that counts what is missing: `… +N lots de plus`, or, when even the lots in progress do not fit, `… +2 lots en cours non affichés · +N lots de plus` (warning colour). Without the project order the tree is the only place a project shows, so the same line counts every project whose line did not fit, by state: `· +N projets ouverts non affichés · +N projets illisibles non affichés · +N projets tous clos non affichés` (L1119). When that line, or `Pas la place de montrer un lot (…)` under the finished projects' bars, is wider than the panel, it takes a shorter form rather than losing a count to the cut at the end: `… hors vue : 2 lots en cours · 4 autres lots · projets : 6 ouverts, 6 tous clos`, then `… hors vue : 2 en cours · 4 lots · projets : 6 ouverts, 6 clos`, then `… 2 en cours · 4 lots · projets : 6 ouverts, 6 clos`, then `… 2 en cours · 4 lots · proj. 6 ouv., 6 clos`; no form merges the states into a total, so two different panels never read the same. `Pas la place (…)` keeps the longest form of the counts that fits and drops `de montrer un lot` first, so widening the panel never removes a state; the lots in progress always come first. The error line of the folder's `cadence.yaml` is not a project: it is never counted as an unreadable one, and when its own line does not fit it is counted apart, `+1 erreur de cadence.yaml non affichée` (`cadence.yaml illisible` in the short forms) (L1119 reviews).

**The tree first in the panel's height, the lots in progress first in the tree (L712).** When the tree is taller than its height, it keeps its first lines as long as they show every lot in progress; otherwise every lot in progress of every project (the « en cours » group of L410: `doing` in the plan, and the parent of such a sub-lot), with the name of its project, comes before any other lot of any project, wherever the project stands in `priority:`; then, only if every lot in progress fit, the rest in display order. A folded project with lots in progress keeps its line (`· N en cours`), and so does an unreadable project. What does not fit is counted by the last line, never absent without a line that counts it. The blocks above the tree (decisions, last deliveries, bench) never take the room the tree needs: the height that shows every lot in progress with its project's name, plus that last line (with none in progress, the first line of the tree); it is computed on the cut itself, not by trying heights. While it does not have it, the blocks fold to one line, in this order: the bench (`Banc : 07-11 10:00  court  ✓ vert`, the newest run, or the running line), the deliveries (their title, `· ✖ N rouge` when one is red), the decisions (their title and count); then they give up that line in the same order — except the bench's folded line, its last verdict (L717: with the panel open and no bench run going, nothing else draws it), which the other blocks give up their line before, and which stays only while the tree, in the height left to it, still shows a lot and every lot in progress; otherwise it gives up its line too. The projects' order region (L449) also comes only when the tree keeps that height. Case that led to it (D-20, 2026-11-12): a 5-run bench added on 11-10 took six lines, the tree got none and the panel said `Aucun lot non clos` while L679 was in progress; and a project in progress placed 7th or 13th of `priority:` in a folder of 13 projects vanished from a panel of 16 to 50 lines, showing other projects' lots without a word, as long as the tree was cut from the top. Computed by `hooks/partage.ts` (`partage`), `buildPanel`, `besoinArbre` and `horsVue` (`hooks/lots.ts`); tested by `tests/partage-l712.test.ts` and `tests/lots-pane.test.ts` (L712). Under 60 columns the `after:` list moves to its own line and the title is cut with `…`, never the id or the state.

**The cycle of a lot as a strip (L413).** Under a lot that is `doing` in the plan **and** whose code review is posed (`reviewed: true` in the lot's tour row), one line draws the plan's stages: `✔ revue posée → ▶ clos → ○ livré` (`✔` done, `▶` current in bold, `○` to come). A `todo` lot, a lot in progress whose review is not posed (nothing happened that a strip could show) and a sub-task get none. Until 3.0.0 the strip began with the stages of the lot's wave (`fiche`, `implement`, `revue`, `correction n/3`, `porte`, `UX`, `intégration`, `prêt`, with their durations), read from the wave state; since L855 no wave runs, and L980 removed that part. The strip takes one more row (it counts in the panel's height, in the `… +N lots de plus` cut and in the pointer region's rows) and is as wide as the body minus the id's indent; too long, it folds the finished stages into `✔ n`, then replaces the arrows with spaces, then cuts its end with `…`. Computed by `hooks/cycle.ts` (`cycleOf`, `cycleSegments`), drawn by `hooks/lot-row.tsx`; tested by `tests/cycle.test.ts` (L413), `tests/lots-pane.test.ts` and `test/lead-tour-lots.test.ts` (R12: `reviewed`).

**Lots in progress: budget and duration (L414).** This block was fed by the lots of a live wave only; since L855 no wave runs and it stayed empty, and L980 removed it (its code, its place in the sharing of the panel's height, and the `cadence perf` read it relied on). A spending view of the `cadence run` runs would be a new block of its own.

**Last delivery of each project (L415).** Under the decisions, `Dernière livraison par projet (N)` shows one line per project that has delivered: `✔ finance  3f9a1c2 · il y a 2 j · verte · 2 lots clos non livrés : L12, L13`, or `✖ … · rouge` in red when the last delivery failed; `rien à livrer` when every closed lot was delivered, and nothing after `verte` when the plan is not known. It reads the journal `cadence deliver` writes (`.git/cadence/deliveries.log`, one `day sha` line per green delivery, and `deliveries-failed.log`) through the `LAST_DELIVERIES` script (python3, the folder and each direct sub-folder whose `.git` is a folder, like the failed-delivery script; run at each 5 s refresh **while the panel is open**): the last delivery is the red one when `deliveries-failed.log` was modified after `deliveries.log` (the files' modification date decides, as for the failed deliveries), the green one otherwise; a repository with no readable line is absent. The age counts days from the journal's day (the journal has no hour): `aujourd’hui`, `hier`, `il y a N j`. **Closed lots not delivered**: `cadence lead tour --json` gives each project row `closed`, the closed lots (`done`, archived ones included, lots with an `every:` left out) as `{ id, finished }` (plus `delivered: true` when the plan says the lot delivered: its native `delivered:` key, or, on a plan kept by another tool, a lot closed in a state listed by `plan.deliveredStatuses` — L530, for lots deployed outside `cadence deliver`, whose delivery the journal does not know; such a lot is never listed); a sha deployed outside `cadence deliver` is logged by `cadence deliver --constat` (L718), which also ends a red delivery shown as the last one; otherwise a lot is delivered when a green delivery happened on the day it was closed or after (the rule of the delivery delay in `cadence perf`), so it is not delivered when closed **after the day of the last green delivery** — a red delivery delivers nothing, and a project that never delivered green counts all its closed lots. A project absent from the tour, in error, or read by a `cadence` too old to give `closed` shows no count (not « rien à livrer »: we do not know). Order: red first, then the most undelivered lots, then the name. Height (`deliveriesHeight`): the title and one line per project, within what the decisions leave of the half of the body, `… +N projets` when they do not all fit, nothing under two lines; then the height share (L712, `hooks/repartition.ts`) folds the block to one line, or to none, when the tree, or the project order with it (L1171), needs the room; the tree keeps the rest. Calculation: `hooks/deliveries.ts` (`deliveriesOf`, `buildDeliveries`, `parseLastDeliveries`). Tested by `tests/deliveries.test.ts` (L415 R4 to R11), `tests/lots-pane.test.ts` (R12 to R14, panel mounted), `test/hud-livraisons-l415.test.ts` (R2, R3: the real script on real journals) and `test/lead-tour-lots.test.ts` (R1: the `closed` field).

**What is waiting for a decision (L412).** Above the tree, a block `Ce qui attend une décision (N)` gathers what the person has to settle; it exists only when there is something to settle. Since the waves were retired (L855) it holds the failed deliveries only: `✖ project  livraison : <short sha> · <reason> (<day>)` in red (7 characters: deliver writes the full 40-character sha in the log). The block never takes more than half of the body (3 lines at least): past that, the first decisions that fit, then `… +N décisions de plus`. Failed deliveries come from the `DELIVERIES` script (collect.ts, python3), run at every 5 s refresh **while the panel is open**: for the folder and each direct sub-folder whose `.git` is a directory, the last line of `.git/cadence/deliveries-failed.log`, unless `deliveries.log` was modified after it (a green delivery clears the failure; file modification times decide, the day on the line cannot order two writes of the same day). The plan decides: the panel's board (read from `cadence lead tour --json`) drops any decision whose lot is no longer open in a project the tour read, so a UX verdict recorded then `raf done`, or a handed-back lot taken over and closed, disappears at the next plan read; a project missing from the board, in error or without lots keeps its decisions. The questions, handed-back lots and UX verdicts of the waves are gone with them: a `cadence run` that asks a question says it on its own line of the band and in `cadence run --liste`.

The data is the `lots` field of `cadence lead tour --json` ([lead tour](lead.md#lead-tour)), read together with its `progress` (same call, same folder). While the panel is open, the modification date of each plan (`.cadence/raf.yaml` and `cadence.yaml` of the folder and of its direct sub-folders) is read every 5 s, one `stat` each: a changed plan, like a wave transition, triggers a new reading before the minute is over. Cost of the `lots` field (R18, measured on 2026-10-28 with `cadence lead tour --json` on the parent folder of ten projects, three passes each): before L401 (cadence 1.19.1, no `lots`) 8.0 / 9.1 / 7.3 s and 86 KB of output; after (the L401 code) 7.5 / 7.0 / 8.4 s and 188 KB (192,503 bytes). The output more than doubles in size but the duration stays in the same order, under the 20 s refresh delay of the band, so the rule holds.

### The machines panel (`/hud machines`, L996)

One pane, live, for the `cadence run`s of every machine the lead works with: this one and the others declared in `cadence.yaml`. Nothing in the
mod names a machine or a folder: the list is the `hud:` key of the nearest `cadence.yaml` that declares it, from the session's folder up through
its parents (the projects folder with `priority:`, typically), so the same mod serves another account with other machines.

```yaml
hud:
  local: Big-Blue          # name of this machine in the panel; without it, its hostname
  machines:
    # a command whose output is `cadence run --liste`, run with `sh -c` (20 s at most); a `# <repository>` line names the repository of the runs after it
    - name: mini-blue
      command: "ssh mini-blue-wsl 'for d in ~/dev/projets/*/; do echo \"# $(basename $d)\"; (cd $d && cadence run --liste); done'"
    # or a file holding that output, written by the machine itself (cron, a shared folder); its age is the file's modification date
    - { name: portable, file: ~/partage/runs-portable.txt }
```

```
Big-Blue (ici)  ·  1 run vivant · 1 question · ⚙ 2 agents : revue, sonde
  ▶  cadence:L996  en cours  depuis 28 min  un panneau des machines
  ?  ol:L7  question  lancé il y a 1 h 00  « Faut-il garder le format A4 ? »

mini-blue  ·  1 run vivant  ·  lu il y a 20 s
  ▶  aether:L12  en cours  depuis 30 min  carte des pressions
  ✓  cadence:L989  intégré  lancé il y a 1 h 10  retouche de la page d'accueil

portable
  ✗ fichier absent : /home/s/partage/runs-portable.txt
```

Per machine, a bold header (its name, the live runs, the runs waiting on a question, for this machine the subagents of the session that work, and for the others
the age of the reading), then one line per run: state glyph (`▶` live, `?` question, `·` waiting for a gesture, `✓` integrated), `repository:lot` (the run id
without a lot), its state in the words of the band, how long it has been running (`depuis`) or since it started (`lancé il y a`), then the request, or for a
question its first line. **This machine** is what the band already reads every 5 s (the collector's runs, L687, which now carries the question text of a run
in state `attente`) and the session's agents: no extra call. **The others** are read when the panel opens, then every 30 s while it is open; while it is closed the band reads them
every 60 s for its « can I close? » line (L1120, one reading at a time, shared with the panel). Their runs come from the text of `cadence run --liste`: the id (its start time, UTC), the first word of
the state, the request and its `  · ` notes; the lot is the one the request cites (`Lot L996 …`, `Lot Q4/accueil-4 …` for a sub-task, or the id that opens it). A question of another machine shows
as `question en attente (texte sur la machine)`: `--liste` prints only its first line, in the note `cause : …` (L1137), which the panel does not read. Shown: the live runs first (running, or waiting for the quota with a process),
then those waiting for a gesture started less than 7 days ago, then the integrated ones started less than 2 h ago; 6 per machine, then `… +N runs`.
A reading that fails always has its own red line under an orange header, never an empty machine (L996/t1, t2): a command that exits non-zero says
`✗ injoignable (code 255) : <its last line>`; one still running after 20 s (or that cannot start) says `✗ pas de réponse en 20 s (délai dépassé ou commande
non lancée) : <the error>`; a missing file `✗ fichier absent : <path>`, an unreadable one `✗ fichier illisible : <path> (<the error>)`; an output (exit code 0,
or a file) with no run and no `aucun run` line — empty, an ssh banner, `cadence: command not found` — says `✗ sortie illisible : <its last line>`, not
`aucun run à montrer`, which only `aucun run` gives. A reading older than 10 min (a file nobody rewrites) turns the header orange, `périmé`.
Tested by `tests/machines.test.ts` (the collector on recorded `--liste` outputs), `tests/machines-pane.test.ts` (the panel mounted, 30 s cadence, closed
panel, each reading failure) and `test/hud-machines-liste-l996.test.ts` (the parser on the output of the real `cmdRun --liste`, the collector's question).

**Measure (L996): follow-up calls of the lead per hour.** Before the panel, the lead follows the other machines by hand: `banc-mini-blue.sh recup|etat|attendre`,
`cadence run --liste` (often through ssh) and `tail` of a run's journal. `scripts/suivi-lead.mjs` counts those calls (Bash and Monitor, the lead's own; a subagent's
are left out) in the transcripts of the lead's session, the `.jsonl` files of its folder under `~/.claude/projects/` (the figures below are an example of the
output, not a measure):

```
node scripts/suivi-lead.mjs ~/.claude/projects/<folder of the lead's session> --depuis 2026-12-01T08:00 --jusqu 2026-12-01T18:00
appels de suivi du lead : 2026-12-01T08:00:00.000Z → 2026-12-01T18:00:00.000Z (10 h)
  recup     9  0.9 / h
  liste    31  3.1 / h
  tail     14  1.4 / h
  total    54  5.4 / h
```

Take the **before** figure on working days before the panel was installed and the **after** one on as many working days with the panel open, over the same
hours (`--depuis` and `--jusqu` make the denominator; without them, the span between the first and the last call seen). `--json` gives the same figures for a
note. A command that matches several kinds counts once, for the first (`recup`, then `liste`, then `tail`). Expected: the total per hour goes down; the panel
does not replace `recup` of a finished bench, so that line may stay.

### The cadence panel (`/hud panneau`, L888)

A pane beside the conversation (desktop app; the terminal draws it too) that answers « where is X » and « is it done » at a glance, without asking the lead.
Five sections, in this order, each with its count; a section with nothing says so in one line, and a source that cannot be read says
`⚠ lecture impossible : <source> (<error>)` on every section it feeds — never an empty section that reads as « nothing ».

```
Cadence                                ◷ 11 h 25 · 2 créneaux pris sur 3
À toi · 2
╭ ✋ Poser le verdict UX · maritime UXW-41 ─────────╮
│ En attente depuis 11 h 05    [Valider] [Commenter] │
╰────────────────────────────────────────────────────╯
╭ ✋ Décider de L122 · ol-companion ────────────────╮
│ Garder la carte hors ligne (à décider)             │
│ En attente depuis le 22-11   [Valider] [Commenter] │
╰────────────────────────────────────────────────────╯
En cours · 1 lot
UXW-41 · maritime                       12,78 $ · 3 h 30
  ✓ Run   ✓ Porte   ⟳ Code   ⟳ UX   ◌ Livraison   ◌ QA
Attend : 2 revues (passe 2) depuis 11 h 05 · livrable 7108df7
Bloquants · 1
⏸ cadence tenu par le banc 2026-12-02-1040 (depuis 10:40, juge) · cadence
bloqué : aucun run neuf · Retient 2.0.19 et 15 lots · lancé à 10 h 40
En fond · 2
◎ Veille outils · édition 2 en cours
◎ Boîte du compte pro · rien de nouveau
Livré aujourd'hui · 2
✓ L103 · codex · QA conforme
✓ L264 · warhammer · QA à faire
```

- **Header**: the time of the last reading and the slots taken on the applied cap, as the band reads them from the registry (live `cadence run`s and the
  lead's sessions not yet expired, `cadence lead plafond`). While an engine of lots lives, the time alone, and under it the places of the engine by machine,
  as in the band (L1329).
- **À toi** comes first: each decision that waits for the person, framed with a hand (never the colour alone) with its project, its lot and since when.
  A run's question (state `attente`; one of more than 48 h whose lot is closed in the plan is no longer shown, L1188), a run handed back (failure, conflict, red gate…; a run that carries several lots, `--avec`, asks once, on the lot of `--lot`, L1346), the UX verdict of a visible lot once its run is integrated (only
  while `lead.ux` of the folder's `cadence.yaml` is `human`, the default), a failed delivery (the journal of `cadence deliver`, L412), a lot « à décider »
  (title or note, as the draw rule of the tour). Its buttons put a draft in the prompt box (`Verdict UX de UXW-41 (maritime) : conforme`…): nothing is sent
  or run without the person. With nothing waiting, one line: `✋ Rien ne t'attend`. The decisions of the requests registry are lot L889 (tab B).
- **En cours**: one line per live lot — a lot that a `cadence run` of the last 7 days played (or a live one) and that the plan does not call delivered:
  id, project, the cost of its runs (the cost of a run that carries several lots is on the lot of `--lot`; a further lot with no run of its own reads
  `compté sur L12`, and one that a finished run left without a commit is not a lot it played, L1346) and the time since its first run; then its chain over the 6 steps **Run, Porte, Code, UX, Livraison, QA**,
  each with an icon and a word: `✓ fait`, `⟳ en cours` on the accent background, `◌ à venir`, `▲ rouge`, `⊘ sans objet` struck through (the UX of a lot
  that is not visible, the delivery and QA of a project without a delivery journal). Under it, what it waits for, since when and the deliverable sha
  (the integrated sha of its last integrated run). The run and the gate come from the run's state; the reviews from the plan (`raf review`, `raf ux`: a
  non-compliant verdict stays red until a correction run started that day or later); code review and UX verdict run together once the run is integrated;
  the delivery from the plan (`delivered:`) and the delivery journal; the QA from the lot's latest note that starts with `QA` (`raf note L84 "QA conforme"`,
  `QA : 2 bloquants` — « non conforme » or a « bloquant » makes it red; « 0 bloquant », « aucun bloquant », « non bloquant » do not, L888/t1).
- **Bloquants**: first each repository an open publication holds (`⏸ cadence tenu par la publication 2.0.21 (depuis 15:19, <étape>)`, then
  `bloqué : aucun run neuf · en cours : …`, L956, as in the band); then the bench in progress (`en-cours.json`: `⏸ cadence tenu par le banc <id> (depuis …, <phase>)`,
  then `bloqué : aucun run neuf` and what it holds back), else the last bench run if red, with what it holds back (its candidate version and the lots closed
  since the last version tag, `unpublished` of the tour) and its start time. When the bench cannot be read (non-zero exit, 4 s timeout, unreadable
  output), the section says `lecture impossible : banc (…)` instead of `Rien ne bloque` (L888/t1).
- **En fond**: what runs in the background, in secondary text: the `fond:` list under `hud:` of the nearest `cadence.yaml`, same form as `machines:`
  (`- { name: Veille outils, command: "…" }`, `- { name: Boîte, file: ~/…/etat.txt }`); the last line of each output is shown, a failure says why.
  Without the key: `Aucune source déclarée (clé hud.fond de cadence.yaml)`.
- **Livré aujourd'hui**: the lots the plan says delivered today, with their QA (`QA conforme`, `QA non conforme`, `QA à faire`).

Read only while the panel is open: every 5 s like the band, the states of `cadence run` (`.cadence-run/` of the session's projects folder and of its parent,
and the folder of each registered run; a run closed by `--clore` or untouched for 7 days and not held is left out) and the delivery journals;
`cadence lead tour --json` at most once a minute or when a plan changes (it now carries, per open lot, `review` and `ux` with their outcome, `visible`,
`decide` and `qa`, and per closed lot `deliveredOn`, `qa` and `visible`); the `hud.fond` sources every 30 s. Closed, nothing is read. Nothing in the mod
names a folder, a project or a person. Tested by `tests/cadence-pane.test.tsx` (one test per criterion A1-A9 of the validated mock-up, mounted in the mod),
`tests/cadence.test.ts` (the chain, the live lots, what a lot waits for), `test/run-states-l888.test.ts` (the reader on real state files) and
`test/lead-tour-chaine-l888.test.ts` (the tour fields).

### Banc (cadence 2)

The state of the cadence 2 bench, one line at the bottom of the band, drawn only when `historique.jsonl` exists (`$BENCH_ROOT`, else
`~/bench-cadence/`; one line per run, written by `ligneHistorique` of `v2/src/bench/verdict.ts`). The file is read every 5 s by the
`BANC_READER` script (collect.ts, python3); no cadence command runs, and an unreadable line is skipped.

- `banc ⟳ 3/6 bancs · 3-ol-companion-L241 #1 · bras equipe-legere · 7 min (depuis 1 h 24)` in the accent colour, first of the bench lines, while a run is going (`en-cours.json` next to `historique.jsonl`, read by the same script); orange with ` · bloqué ?` when the phase has not changed for 6 h. During a sequence run (`cadence2 bench sequence`) the line reads `séquence ⟳ aether-b68 · étape 3/6 · répétition 2/2 · bras sequence-v2 · 7 min (depuis 1 h 24)` (step 0 is the preparation; the repetition shows from 2 repetitions on). It stays in the band while the lots panel is open, and the panel does not repeat it (L716);
- `banc ✓ 08-11 court · eq-legere/A` in green: the last run is green (Paris day, kind of run, candidate against A). The kind: `séquence`;
  `micro` or `mécanique` for a run without AI judge (`niveau` in the history line, L689); `court` for benches 1, 3 and 7 exactly (1, 3 and 6 before L739), `hebdo`
  for a run of every bench, `éclair` for bench 1 alone, else `N bancs`;
- `banc ✗ 08-11 : temps total, relecture aveugle` in red: the last run is red, with its first three red criteria.

No weekend run is required any more (L689, Sylvain's decision of 2026-11-13): the band no longer shows `⚠ weekend manquant`.

The lots panel (`/hud lots`) shows, under the last deliveries, `Banc : 5 derniers passages`, the newest first: Paris day and hour, kind,
`✓ vert` or `✗ rouge : <red criteria>` (in red). When the tree needs the height, the block folds to the newest run on one line (`Banc : 13-11 18:00  court  ✗ rouge : tokens, durée`) and keeps it as long as the tree still shows every lot in progress without that line; it never hides one (L717), and without the project order it gives its line up at the one height where it alone keeps a project off the tree (L1119). Computed by `hooks/banc.ts`, tested by `tests/banc.test.ts` and `tests/lots-pane.test.ts` (L717: the same lots in progress shown with and without a bench, from 3 to 45 lines).

The source lives in [`plugins/cadence-hud`](../plugins/cadence-hud/README.md) (its README is the short card; this page is the single description of the band and makes the reference); it is not part of the npm package. To work on it:
`claude plugin validate plugins/cadence-hud`, `claude plugin test plugins/cadence-hud`, and
`tsc -p plugins/cadence-hud` once Claude Code has loaded the plugin at least once (it generates
the `.claude-plugin/types` the tsconfig extends).

To load the mod from a local copy instead of the marketplace, put it in `CLAUDE_CODE_PLUGIN_DIRS` (for example `~/.claude/mods/cadence-hud`). On the cadence repository, `npm run service -- <sha>` keeps that copy up to date (L419): it synchronises `plugins/cadence-hud` of the version put in service into `~/.claude/mods/cadence-hud` (`--mod-dir` for another folder), leaving `.claude-plugin/types` alone. The folder must already exist; it is never created.

`node scripts/porte-mod.mjs` plays the two together (`claude plugin test`, then `tsc -p … --noEmit`, both even if the first is red). In cadence's own gate it is played by `test/porte-mod.test.ts`, since `vitest` excludes `plugins/**`: `porte.test` stays the single `npx vitest run` (a composed gate would refuse `testReplay`), and a mod whose tests or typing are red turns the gate red (L417). A worktree has no generated `.claude-plugin/types`: the script takes them from the copy Claude Code loaded (`~/.claude/mods/cadence-hud`); with none, the gate is red and says why — typing is never skipped. A local copy written by an older Claude Code than the loaded copy is replaced by it, and the gate's output names the version that wrote the types it checks against (L888: a stale copy turned the gate red on `maxLines` of `Text` and `placement: 'widget'`, both declared by the installed engine's types). The test is skipped, with vitest's own « skipped » count, on a machine without the `claude` binary.
