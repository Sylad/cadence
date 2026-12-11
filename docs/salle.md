# The machine room (`cadence salle`)

`cadence salle` (L1126, D-82) opens a local page, the *salle des machines*. It shows live:
- the runs in flight on each machine;
- the chain of one run, step by step;
- the log of events (*fil de bord*);
- the commits of each project over the last 30 days (*l'océan*).

The page looks like the navigation display of an airliner, but nothing on it is decoration. Every movement is an event:
- A plane moves to the next beacon when its run enters a new step.
- A flash marks an integration.
- A new line enters the log.

With no event, nothing moves, and nothing jumps (below, « Movement »). The page follows the validated mock-up
(`docs/maquettes/salle/demo-v2.html`): same zones, same style, real data (below, « The page, zone by zone »).

```sh
cadence salle               # http://127.0.0.1:4317/ ; Ctrl-C to stop
cadence salle --port 8080
cadence salle --etat        # the runs of this machine, as JSON, for another room (below)
```

The server listens on 127.0.0.1 only. It reads every 2 s and pushes the page only when something changed. The page loads nothing from
the network: its script, its style and its fonts come with the package. The fonts are B612 and B612 Mono, under the SIL Open Font License
(`templates/salle/polices/OFL.txt`). It works behind a proxy and offline.

## Zero config

Without a `salle:` key, the room has one machine, `locale`. It reads the runs that `cadence run --liste` reads: the state files of
`../.cadence-run/`, for the current repository and for the projects of the parent folder (the folder of the lead when its `cadence.yaml`
carries `priority:` or `lead:`). With no run, the page says so and says how to launch one.

## Declaring machines: `salle.machines`

The room reads the `salle:` key of the lead's `cadence.yaml`, else the one of the repository. Nothing in cadence names a machine: names,
labels and the way to read each one come from here.

```yaml
salle:
  machines:
    - { nom: portable, description: my laptop, lire: local, creneaux: 3 }
    - { nom: tour, description: office machine, lire: ssh, hote: tour, dossier: ~/projects }
    - { nom: ci, description: shared runner, lire: fichier, fichier: /mnt/share/ci-salle.json }
    - { nom: runner, lire: commande, commande: "docker exec runner cadence salle --etat" }
  sources:
    - { nom: moteur, fichier: ~/.cadence/moteur/journal.log, machine: tour }
  bloqueApres: 20          # minutes without any sign of life before a running run is « bloqué » (20)
  port: 4317
```

`description` is the line under the machine's name on the map (`libelle` is still read). `sources[].nom` names the tool that
writes the log (default `moteur`): « lancé par le moteur » in « À bord » comes from it. `sources[].machine` (optional) only names the
machine of the source's own failure line (« 1 source illisible ») ; it is never the machine of the lines it holds: each line names
its own, or none (below).

| `lire` | How the machine is read |
|---|---|
| `local` | the state files on this machine (as in zero config) |
| `ssh` | `ssh <hote> cadence salle --etat`, run in `dossier` when given; batch mode, 10 s to connect |
| `fichier` | a file that the machine writes with `cadence salle --etat > file` (a share, a sync) |
| `commande` | any command, run by `sh -c`, that prints what `cadence salle --etat` prints (above: inside a container) |

A remote machine is read every 10 s, each one on its own: a machine that does not answer delays no other. Out of reach, its route
turns amber and dashed, with the error and the time of its last good read; its last runs stay on the page. The error says what
happened: the command's own message (`ssh: connect to host … Connection refused`), `pas de réponse en 30 s`, `coupé pendant la
lecture (N octets reçus)` when the connection dropped in the middle of the answer, `réponse tronquée ou illisible` when the
answer is not whole. An answer that arrived whole is read even if the connection dropped right after it. A `fichier` read while
it is being rewritten is read again 300 ms later before being called unreadable. A wrong `salle:` key fills the whole page with
the error and the path of the key.

A machine that stops writing its state (a closed laptop, a sync that stopped) leaves a file that still reads. Past 5 minutes, a
snapshot that no longer changes is called frozen: the route turns amber and dashed, « figée depuis 14:27 » under it and « 1 figée »
in the title, and its runs in flight say « vu à 14:27 » instead of a flight time that keeps growing. A machine whose clock is late
but whose snapshot changes at each read is not frozen. The runs left from the last read of a frozen or unreachable machine are
never « bloqué » for their age: a healthy run lasts 93 to 124 min without a sign, and it is the machine that is no longer read, not
the run that stopped. The machine says so (« non lue depuis HH:MM », « figée depuis HH:MM », and the grey banner); its runs stay as
they were read, in grey, until the engine's log says otherwise (below), a newer run of their lot exists, or 24 h have passed since
their last sign of life (they then leave the sky for the folded line).

## Steps: what the route shows

The columns are those of the mock-up, and a run's step says which one its plane is in:

| Column | Step of the run |
|---|---|
| `Lecture` | `Lancé`, `Maquette` |
| `Code` | `Session` |
| `Tests` | a `Tests` step, when a run or a source notes one |
| `Porte` | `Porte` |
| `Revue` | `Revue`: shown only when a source is declared or a run has a review step |
| `Intégré` | `Intégré`, ticked only once the run is integrated |
| `En prod` | `QA`, `En prod`: shown only when a delivery is known (a `LIVRÉ` line of a source, the `cadence deliver` log of a project, `.git/cadence/deliveries.log`, or a run at that step) |

A column without a source is absent, not empty; once shown, it stays while the page is open. Inside its column, a plane in
flight glides slowly towards the next beacon with the time spent in the step (it never reaches it); a run that is not in
flight, or whose machine is not read, does not glide.

`cadence run` writes each step it enters, with its time, in the `etapes` field of its state (session, porte, revue, integration, fin).
A session that resolves a conflict at the rebase stays in the run's current step: at the integration, the plane stays on `Intégré`.
A step of another tool, such as a pre-reading by a lot engine, appears only when a source declares it (below).

A run's status:

| Status | When |
|---|---|
| en vol (green) | `en-cours`, its process alive, a sign of life less than `bloqueApres` minutes ago |
| attend (amber) | a question is waiting for an answer (`attente`), or a quota; a question older than 2 h leaves the sky and stays in the amber banner (« question posée depuis hier 19 h 12 · hors place ») |
| bloqué (red) | red gate with no correction left, unresolved conflict, refused integration, failed session, no commit, cost cap, dead process, or `bloqueApres` minutes without a sign of life, counted by the machine that runs it — never by the room for a machine it no longer reads |
| intégré (magenta) | integrated; its plane flashes on the `Intégré` beacon and leaves the sky 2 min later |

A sign of life is the last write of the run's state, lock or `--fond` log, or of the transcript of its Claude Code session. A session
that works writes, so a quiet hour of coding is not « bloqué ». A finished or stopped run stays on the page 24 h after its last sign
of life; a closed one (`cadence run --clore`) leaves it.

## More sources: `salle.sources`

A source is a log file, of which the room reads the last megabyte. **One line = time, type, machine, lot, text**, separated by tabs,
or an engine's line with spaces, `2026-12-10 11:16 LANCÉ [machine] project:lot text` (the word in capitals is the type; `REVUE` and
`LIVRÉ` lines feed the `Revue` and `En prod` columns and the counters of the day);
`#` starts a comment, and a malformed line is skipped:

```
2026-12-10T14:27:41+01:00	lance	tour	atlas-web:L212	launched by the engine
14:26	etape	tour	atlas-web:L212	Pré-lecture
```

- **heure**: ISO 8601, or `HH:MM[:SS]` for today, local time. Lines older than 24 h are left out.
- **type**: free (`lance`, `question`…). The type `etape` declares a step named by the text: it enters the chain of the run with the
  same machine and lot, at its time.
- **machine**: the name of a declared machine; `-` or empty: no machine. A line is never given the machine of its source (an engine
  running on one machine writes the lines of all of them).
- **lot**: `project:lot`, the lot alone, or `-`.
- **texte**: the rest of the line.

Each line appears in the log of the page, next to the events of the runs. The room reads whole lines only: a last line still being
written waits for the next read. An unreadable source (missing, a folder, no right to read) gives one `source` line, dated from
when its message appeared: read again every 2 s, it stays the same line and pushes nothing to the page; the title counts it
(« 1 source illisible ») as long as it lasts, even past 24 h, and the log keeps it at the top, even under 200 newer events.
A line with a time only (`23:58`) is the last time it was that hour: read at 00:01, it is yesterday's. Up to 10 minutes ahead
is accepted as written, for clocks a little off, on both sides of midnight: `00:02` read at 23:55 is two minutes past the coming
midnight, not this morning. A step declared by a source goes to one run only: the last run of that lot launched at most 10 minutes
after it (the engine picks the lot, then launches), on its machine when the line names one, on any machine otherwise; two runs of a
lot never share it, on one machine or on two.

Every other line (`REVUE`, `LIVRÉ`, a question…) belongs to the last run of its lot launched before it, on its machine when the
line names one: only `LANCÉ` and `etape` lines get the 10 minutes ahead. « À bord » shows the lines of one run only, up to the
launch of the next run of the same lot. A line written once but read twice (two sources, or a local log also exported by a remote
machine) is one line: same time, type, lot and text. An ISO time with `Z`, an offset or milliseconds is read at its instant.

## A machine that cannot be read

When the room cannot read a machine (`ssh` refused, `cadence` absent on it…), it keeps what the engine's log knows: a `LANCÉ <machine>
<project>:<lot>` line whose lot the log has not ended since is a run in flight there. Its plane is an outline with a dotted
halo and no trail, in the `Code` column, named `project:lot · vu par le moteur, dernière ligne il y a N min`; it counts in « runs en vol », and « À bord » says
« détail non lu (machine non lue) » for its Session and Porte boxes. The margin says « non lue depuis HH:MM » (the first failure in a
row) and « runs du journal du moteur »; a grey banner names the machines not read, with the reason in a few words
(« ssh : cadence absent »). A run already read is never added twice. Such a run is judged on its own lines only: its `LANCÉ` and the
later lines of its lot that name its machine or none (a `REVUE`), never the other runs of the log. The engine writes nothing while a
run works, and healthy runs have lasted 93 to 124 min without a line, so such a run is never « bloqué » for being silent: it flies, and
its label says how old its last line is (« vu par le moteur, dernière ligne il y a N min »). Only a word of the engine for its lot
changes its state: `FINI`, `INTÉGRÉ…`, `A_REVOIR`, `RELANCE` or `VIDE` ends it (it leaves the room), as does a later `LANCÉ` of the
same lot on another machine; `QUESTION`, naming its machine or not, makes it wait (« question posée », amber, in the banner with the
machine where to answer); `ÉCHEC`, `ARRÊT` or `REFUS` blocks it (red, « bloqué depuis N min » since that line); any other line is a
sign of life. With no end written 24 h after its last line, it leaves the sky and « runs en vol » for the folded line:
« run du moteur sans fin écrite — vérifier sur <machine> », with no command (it is not a run of `cadence run`, `--clore` cannot
close it). The room keeps 48 h of the log for these runs only; the log and the counters keep 24 h. `cadence salle --etat` exports
the lines of the last 48 h, all of them, so a log read through another machine folds its runs the same way.
The same words apply to the runs left from the last read of a machine no longer read (unreachable or frozen): the engine's log wins
over what is left of its last read. A run the log says finished (`FINI`, `INTÉGRÉ…`, `RELANCE`…) or launched again (a later `LANCÉ` of
its lot, on its machine or another) leaves the room, and the relaunch enters it as a run of the log; `QUESTION`, `ÉCHEC`, `ARRÊT` or
`REFUS` changes its state as above. A run's own `LANCÉ` is the one of its machine written from 10 min before its start to 1 min after.
A run in flight that nothing proves (known from the log only, or left from the last read of such a machine) also leaves the sky and
« runs en vol » as soon as a newer run of the same `project:lot` exists on any machine — a lot launched again by hand elsewhere writes
no `LANCÉ` — and the folded line says « relancé à HH:MM »; a run of the log stopped by an `ARRÊT … par le lead` line says « arrêté
par le lead » once folded. Two runs in flight of one lot, both read on their machines, stay two planes. Two `LANCÉ` of one lot in
the same minute on two machines are two lines: a line read through several machines counts once only when its machine is the same. An engine restarted
after being killed cannot be told from a silent one: a `LANCÉ` left without `FINI` flies until its 24 h, and the new engine's lines
for other lots are not that run's. Its project is the one the line names: a project of the folder, or the main repository of a worktree of one of them (read in
git: `cadence-L1126_t1`, a worktree of `cadence`, is `cadence`); a worktree already removed by its name, when it is a project of the
folder followed by the lot, without the `.<machine>-` prefix and the `-lead` and `--passe-<n>` suffixes (`atlas-web-Q4_admin-6-lead`
for lot `Q4/admin-6` is `atlas-web`; `cadence-L1126_t1` for lot `L1126/t2`, a sibling task, is `cadence`) — the same for the project of
a run; never a project whose name it merely starts with (`atlas-web-admin` stays `atlas-web-admin`). « Lancés aujourd'hui »
counts every `LANCÉ` line of the day, plus each run read that no such line names (same lot, 10 min apart at most): a lot launched
twice counts twice, and the count is the same whether its machine is read or not.

## The page, zone by zone

- **Title and counters**: « N machines, M projets… » from the config and the folder; four counters, always shown: runs in flight
  (live runs only: a stopped run is not in the sky), launched today, integrated today, reviews today. « Today » starts at local
  midnight; a run or a line seen by two machines or two sources counts once.
- **The sky**: one route per machine, its name and `description`, the columns above; 470 px for three machines at 1440 px.
  A plane is named `project:lot` (the project of the repository, never the name of a worktree) and its colour follows its step
  as in the mock-up: green from `Lecture` to `Tests`, amber at `Porte` and `Revue`, magenta at `Intégré` and `En prod`; red only
  for a blocked run that waits for the lead (red gate, conflict, refused integration…, « bloqué depuis N min »). A stopped run
  (its process interrupted or dead) is neither in flight nor in the sky: it is in the folded line under it (« arrêté vers HH:MM »),
  as is a stopped or waiting run whose lot was launched again (« relancé à HH:MM »). A route keeps room for its margin, even with
  one or two rows: its name above the line, its description, or instead its state, below.
- **« À bord »**: the run launched last, or the one clicked. Six boxes (Moteur, Session, Porte, Revue auto, IA locale,
  Lead) on one row, each done, running, red or waiting; a box without a source is absent: « IA locale » is there once a line names a pre-reading and its file
  (`pré-lecture …: diff-….md`). Under them, the last 4 lines
  of this run, each named by the box that wrote it (Moteur, Session, Porte…). The engine's lines of a remote machine (`--etat`)
  open the Moteur box and « lancé par le moteur » as local ones do.
- **Fil de bord**: the last 12 events, one line each (cut with « … », whole on hover). **L'océan**: the commits of each project over the last 30 days.

| State | What the page shows |
|---|---|
| no run | the routes, and « Aucun run en vol » under the sky |
| machine not read or frozen | dashed amber route, « non lue depuis HH:MM » / « figée depuis HH:MM », a grey banner with the reason; runs the engine's log says in flight drawn as outlines (below) |
| question | amber plane « question posée · hors place », a light banner under the title with the command to answer; past 2 h, the banner only |
| blocked, less than 24 h | red plane in the sky, « bloqué depuis N min » |
| stopped (process interrupted or dead) | out of the sky, in the folded line « N runs arrêtés », « arrêté vers HH:MM » |
| blocked or waiting for quota, no sign of life for more than 24 h | out of the sky, in a folded line under it with `cadence run --clore <id>`; a question never folds: past 2 h it is in the banner only |
| seen by the engine only, no end written 24 h after its last line | out of the sky, in the folded line: « run du moteur sans fin écrite — vérifier sur <machine> », no command |
| no source for a box or a column | the box or the column is absent |
| loading | grey shapes for 1 s at most, then « connexion… » |
| wrong `salle:` key | the error and the path of the key, instead of the page |

## Movement

- **One row per plane.** Each run in flight on a machine has its own row: the first on the line of its machine, then one row
  above it, one below, two above, two below (26 px apart). It keeps that row as long as it is on the map; a new run takes the
  first free row. Planes never swap rows.
- **A trip, not a jump.** When a run enters a step, its plane slides along its row to the new beacon in 0.6 s, and its trail,
  which starts at the first column, grows with it.
- **The flash comes on arrival.** A run integrated while the page is open slides to `Intégré`, then flashes. Choosing another
  run meanwhile does not cut the flash. Two runs integrated at once each make their trip.
- **Nothing jumps.** A route reserves its rows (`creneaux`, else 5, 26 px apart) and never shrinks while the page is open; it grows only when
  a run arrives beyond them. Every route has the height of the largest, 5 rows at least, as in the v3 mock-up. « À bord » keeps its height
  whatever run it follows: its six boxes stay on one row, never scrolled. On a phone, each machine card
  reserves its lines the same way.
- **Columns from the start.** The map shows the columns of `cadence run` from the first view (`Lecture`, `Code`, `Tests`,
  `Porte`, `Intégré`): `Revue` and `En prod` enter when their source exists, and stay.
- **One line per label**, above its plane as in the v2 mock-up: the lot alone in flight (the column says the step), then « bloqué depuis N min » or the reason it waits. It never
  crosses a trail; a remote machine that cannot be read, or whose state is frozen, says so in the margin under its name, in place
  of its description (« non lue depuis HH:MM », the detail on hover).
- **Never under a neighbour.** A label passes neither under another plane nor under what surrounds it (its halo, the disc of a
  blocked run, the rings of an integrated one): it starts after the one that covers its start and stops before the next, cut
  with « … »; hovering a cut label shows its whole text. It never leaves the map either.
- **The time in the current step** is in « À bord ».

## Reliability and cost

The room reads the state files and the sources every 2 s:
- A remote snapshot older than the one shown (a file synced late) does not replace it.
- A state file caught while it is being written (cut JSON) gives the run of the previous read, not a run that vanishes and
  comes back.
- With 0 runs, the page explains how to launch one; with 30 runs, every one is on the map, labels apart.
- Measured by `test/salle-moteur-l1126.test.ts` outside any browser: one read of 30 runs and a 2,000-line source under 200 ms;
  the server, idle with a page connected, under 2 % of one core.
- Measured in headless Chrome by `test/salle-mouvement-l1126.test.ts`: 300 views in a row (runs that advance, leave and arrive)
  leave the page with the same number of DOM nodes and the same kept state as after 50, and a heap that grew by less than 1 MB.

What the room shows is what `cadence run --liste` says: the same runs (minus the closed ones), the same state, the same launch
time, and the steps with the times written in each run's state. `test/salle-moteur-l1126.test.ts` compares them.

## The GIF of the README

`salle-des-machines.gif` (with `salle-des-machines.png`, its still image for readers who ask for reduced motion) shows the page
of the mock-up at 1440 px on anonymised demo data (`test/salle-demo.ts`: no real machine or project name). Six views in which the
runs advance are pushed to the real page in headless Chrome, captured, and assembled with Pillow on a shared palette:
`SALLE_GIF=<folder> npx vitest run test/salle-t2-l1126 -t "tourne le GIF"`. About 23 images, 1440 px wide, under 500 KB.

## Narrow screens and checks

Under 600 px, each machine becomes a card: a row of beacons, then one line per run (plane, lot, step, time). Labels never
overlap. The tests measure the labels in a real headless browser (`getBoundingClientRect`) at 1440, 390 and 320 px, and check that
the page has no horizontal scroll (`test/salle-l1126.test.ts`); they push views one by one and measure each trip and each block
at 1440, 700 and 390 px (`test/salle-mouvement-l1126.test.ts`), and each label against every other plane and what surrounds it
at the same widths (`test/salle-passe4-l1126.test.ts`). On a phone, a name or a status too long for its line is cut and keeps its
whole text as its title. `?une-fois` reads the room once without the live stream, for screenshots.
