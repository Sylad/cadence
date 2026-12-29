[← cadence](../README.md)

# session

```sh
cadence session start              # notes from the last close, lots in progress (work commit count, `0 commit` included — plan commits are not counted, as in `raf commits` — and last activity; silent ones flagged; then, L473, the open lots whose sub-tasks are all closed, with the command to close the lot),
                                   # the quick wins (« Gains rapides »: ready lots of ≤ 0.25 day or flagged ⚡; L467, docs/raf.md),
                                   # the planned windows (late lots, lots that should have started, deadlines of the next 7 days; L466, docs/raf.md),
                                   # work done since yesterday by lot, drift, repo state, 3 proposals
cadence session start --since "3 days ago" --idle 2
cadence session close              # first line, when lots are in service but not published (L571): N lots done since the last tag v<x.y.z>, age of the oldest (⚠ beyond 3 days, L895), cadence release to play; then commits by lot since the last `session start`,
                                   # commits without a lot, lots in progress with no commit in that window,
                                   # drift, uncommitted / unpushed work; exit 1 while something is still open
cadence session close --since "2 days ago"   # --since overrides the window
cadence session start --all        # from a folder that is not a repository: one "## project" section per
cadence session close --all --depth 2   # sub-folder holding a plan (--depth n: n levels down, 1 by default);
                                   # exit = the worst code of the projects (2 error, 1 open, 0 closed)
cadence session next "finish L3" "review L4"    # shown by the next session start; replaces the previous notes
cadence session next --clear       # erase those notes, on purpose
cadence session context            # `ctx 42 % (84000/200000)`: the context of YOUR session, as the cadence-hud band publishes
                                   # it: the one named by $CLAUDE_CODE_SESSION_ID (set in Claude Code's Bash); --session <id>
                                   # overrides it; with no variable, the folder decides only if a single session publishes for it
                                   # (two sessions in one folder = exit 2, "pass --session"); exit 2 too when no fresh figure
                                   # (band not loaded) = treat as at the threshold
                                   # a second line gives the verdict against `lead.contextThreshold` (tokens, 120000 by default):
                                   # `seuil 120000 tokens : sous le seuil` or `… : atteint` (tokens ≥ threshold)
                                   # a figure older than 2 min is not a threshold (L1223): `chiffre périmé, module cadence-hud
                                   # muet depuis N s dans cette session → /reload-plugins` (own session) with the last figure and
                                   # its verdict then; another session « may be closed »; exit 2 all the same
```

`lead.contextThreshold` is read in the `cadence.yaml` of the lead's folder: the folder where `session context` runs, or else the first
parent whose `cadence.yaml` carries a `lead:` or `priority:` key (run from a sub-project it no longer falls back on the default). When it
is read in a parent, the verdict line names the file: `seuil 500000 tokens : sous le seuil (lu dans /…/cadence.yaml)`. With no such
parent, the current folder and the default apply. The value is an integer ≥ 1,
in tokens, because a percentage moves with the window (60 % is 120k on 200k, 600k on 1M). A zero, a negative, a decimal or
a non-number is refused with the key's name (exit 2, read as at the threshold). It is not scaled to the window: on a window
smaller than the threshold the verdict never reads `atteint`, so set a lower one there.

`session start` records its time in the worktree's state (`session.json`, under the git dir); the next
`session close` takes it as its window and names it in the section title: `Commits de la période (depuis
l'ouverture de 09:12)` (with the date when it is not today). A close never moves the boundary, refused
or not: run again without a `session start` in between (the `session-close` skill does, after fixing a
point), it still reports since that opening instead of an empty period. The period journal (`Fait depuis`, `Commits de la période`) lists work commits only: plan commits (`plan: L1 démarré`) are left out, as in `raf commits`. With no recorded opening, or an
unreadable file, the window is the current day, said as such (`depuis 2026-09-28 00:00`); `--since` is
quoted as given. (A `session.json` written by 0.18.0 after a close, `depuis la clôture de …`, is still read.)

On success `cadence session next` prints what it recorded (`2 lignes enregistrées pour la prochaine
ouverture`, then the lines as written, blank ones dropped), so `session-close` can report
them without running `session start` again.

`--all` runs the same command inside each project found under the current folder —
`.cadence/raf.yaml`, `docs/plan/raf.yaml`, or a `cadence.yaml` with `plan:` — and never enters a project
to look for another. `--since` and `--idle` go to every project; an error in one
project is printed in its section and the others still run. It replaces the shell
loop over the sub-folders. A project that is not the root of its own git repository gets a `✗` line
(and exit 2) instead of the parent repository's plan. `--all` and `--depth` are refused outside `session` (`--depth` is also read by `cadence lead tour`),
and `--all` refuses `--file`, `--config` and `RAF_FILE`: each project reads its own plan. For a one-line-per-project overview, `cadence lead tour`.

A note that quotes a lot already `done` or `dropped` is not relayed as it stands (L347): `session start`
prints it with the lot beside it, `- L217 à faire ⚠ note périmée : L217 done le 24-10` (`dropped` the same
way; the date is the lot's `finished`, left out when it has none; an id is read whole, so `L2` is not found in
`L217`). `session close` lists those notes under `Notes de la dernière clôture à réécrire` — nothing
changes in the verdict — and the `session-close` skill offers to rewrite them with `cadence session next`.
Generic: the check reads the ids of the project's plan, whatever their form. A note that
quotes no finished lot is shown unchanged.

`cadence session next` without a line refuses (exit 2) and leaves the notes of the
last close as they are — it used to erase them silently; erasing is `--clear`.

`session start` opens with a `Version de cadence` section (L984): the same line as `cadence lead tour` — ⚠ and the update command when the cadence in service is behind the version published as `latest` ([lead](lead.md#lead-tour)).

After the repository state, `session start` prints `doc · <project> : …` when the project has no README at its root or no `docs.sync` key (L1124), with the command that lays them down, `cadence init` ([news](news.md#documentation-that-follows-the-code)); nothing when both are there. `session close` does not repeat it: it is not a point of the session to close.

Proposals come from the plan only: lots in progress, then ready lots (dependencies
done), quick wins first. Local state lives in the git directory, never committed:
the close notes per worktree, the delivery lock and log in `.git/cadence/`, shared
by all the worktrees of a clone.

A project that already has its own morning and evening scripts keeps them: name
them in `cadence.yaml` and their output is added to the report, under "Faits
propres au projet", before the proposals (start) or the verdict (close).

```yaml
session:
  start: ./scripts/morning.sh "$CADENCE_SINCE"    # sh, at the repo root, 120 s at most
  close: ./scripts/evening.sh "$CADENCE_SINCE"
```

```yaml
session:
  clean: [ "~/projects/tmp/*", "tmp/*", "test-output-*" ]   # working files to propose for removal at close
  cleanDays: 7                                              # older than this many days (default 7)
```

`cadence session close` then lists, under "Nettoyage proposé", the entries matching these
patterns (`*` stands for part of a name and never crosses a `/`; `~` is the home folder, a
relative pattern starts at the repo root) that were not modified for more than `cleanDays`
days, oldest first — a folder's age is that of the most recent entry it contains, at any depth,
and an entry's age runs from the later of its modification time and its status-change time (ctime):
what `tar xf`, `cp -a` or `rsync -a` just brought in with an old modification time is not old.

An entry is proposed only if it could be measured entirely. Never proposed:

- a git repository, a folder that contains one at any depth, and anything under a `.git` folder;
- a git directory without a `.git` entry — a bare repository (`git init --bare`, `git clone
  --mirror`, `backup.git/`), a `--separate-git-dir`, a worktree's admin folder —, recognised by
  its content as git does (`HEAD` with `objects` and `refs`, or `HEAD` with `commondir`): neither
  it, nor anything inside it, nor a folder that contains one;
- anything `git` tracks, in any repository that has a `.git` entry above it. One limit, stated
  plainly: a bare repository driven with an external work tree (`git --git-dir=~/.dotfiles
  --work-tree=~`) leaves no `.git` beside the files, so its tracked files cannot be recognised and
  can be proposed — never point a pattern at such a work tree;
- a name starting with `.` unless the pattern itself starts that name with `.` (as in the
  shell, `tmp/*` does not match `tmp/.env`; `tmp/.cache-*` does);
- anything reached through a symbolic link matched by a `*` segment: unlike the shell, the walk
  never descends into such a link (`tmp/*/*` lists nothing behind `tmp/link → ../outside`), and a
  folder's age never looks behind a link; the link itself can be proposed, as a link — removing it
  leaves its target alone. Only segments written in full *before* the first `*` follow a link, as
  `cd` would (`~/shared/*` with `~/shared` a link lists the target's entries); once a `*` has been
  crossed no link is followed any more, even on a segment written in full (`tmp/*/out/*` with
  `tmp/run1/out → /elsewhere` lists nothing behind `out`);
- anything that could not be read entirely: a folder that cannot be listed — nor anything
  inside it, even named in full —, an entry that cannot be examined or vanished during the
  walk, an entry under a `.git` that `git` could not answer for. These are listed apart,
  under "Nettoyage : N élément(s) illisible(s), jamais proposé(s)";
- the repository itself, or a folder that contains it.

The command deletes nothing, never fails on the cleanup and does not change the exit code: the
`session-close` skill shows the list and removes the entries only after the human agrees.

The commands get `CADENCE_SINCE` and `CADENCE_TODAY`. `CADENCE_SINCE` is the `--since` as given; on `session close` without `--since` it is the instant of the last `session start` as an ISO 8601 UTC string (`2026-09-28T07:12:00.000Z`), or `<today> 00:00` when no mark exists.
The commands add facts and decide nothing: a failing command is reported and changes neither
the exit code nor the verdict.

## Memory index size (L442)

Claude Code loads the `MEMORY.md` index of the folder it was launched in at every turn: a long index is a
fixed cost of every session. `cadence session close` weighs it and, above a threshold, prints a "Mémoire"
section:

```
Mémoire : l'index MEMORY.md pèse 15700 octets (seuil 12000)
  14 entrée(s) datée(s) (9100 octets) à regrouper sous une ligne vers un index secondaire — le skill propose, l'humain décide
```

- **Where it looks.** `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/<folder>/memory/MEMORY.md`, where `<folder>` is the
  working directory of the command (never the git root: Claude Code indexes the folder it was launched in) with every
  character that is not a letter or a digit replaced by `-`. A symbolic link is followed. With `--all`, each project
  section weighs its own memory.
- **When it speaks.** Only when the file is strictly larger than the threshold, in bytes: 12000 by default, or
  `memory.indexMaxBytes` (an integer ≥ 1) in the `cadence.yaml` the command reads. An absent index, an empty one or
  one at the threshold prints nothing. A value that is not an integer ≥ 1 stops the close (exit code 2, no report), as
  `session.cleanDays` does.
- **Dated entries.** A list line (`- `) whose text starts with a day `dd-mm`, after at most `**`, `[` and `⚠`
  (`- **[31-10 : …`). The name of the linked file does not count, so the line that points to the secondary index is
  never counted. With none, the section says `aucune entrée datée à regrouper`.
- **What it does not do.** It is a proposal, not a condition: the exit code and the « prêt à fermer » line are those of
  a close without the warning, and cadence never writes the memory. The [session-close skill](skills.md) proposes the
  grouping and moves the entries only after the human agrees.
- **Packing on request (L922).** `cadence session close --tasser`, or `session.memoire.tasser: on` (at every start and
  close, written by `cadence init`), moves dated entries to `index-secondaire.md` until the index is under its threshold:
  never a ⚠ line, a rule of behaviour or an undated line, nothing deleted ([gardes](gardes.md#in-cadence-session-packing-the-memory-index-s13)).
- **Unreadable index** (a folder, no read permission): one line `Mémoire : l'index MEMORY.md est illisible (<cause>), sa taille n'est pas contrôlée`; the rest of the report is printed.

```yaml
memory:
  indexMaxBytes: 12000   # bytes; the default
```
