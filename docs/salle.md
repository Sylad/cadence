# The machine room (`cadence salle`)

`cadence salle` (L1126, D-82) opens a local page, the *salle des machines*. It shows live:
- the runs in flight on each machine;
- the chain of one run, step by step;
- the log of events (*fil de bord*);
- the ladder of projects.

The page looks like the navigation display of an airliner, but nothing on it is decoration. Every movement is an event:
- A plane moves to the next beacon when its run enters a new step.
- A flash marks an integration.
- A new line enters the log.

With no event, nothing moves, and nothing jumps (below, « Movement »). A blocked run shows in three places at once: the alert
line under the title turns red, the « bloqué » figure turns red, and its plane turns red with its blocked time on the map.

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
    - { nom: portable, libelle: my laptop, lire: local, creneaux: 3 }
    - { nom: tour, libelle: office machine, lire: ssh, hote: tour, dossier: ~/projects }
    - { nom: ci, libelle: shared runner, lire: fichier, fichier: /mnt/share/ci-salle.json }
    - { nom: runner, lire: commande, commande: "docker exec runner cadence salle --etat" }
  sources:
    - { fichier: ~/.cadence/moteur/journal.tsv, machine: tour }
  bloqueApres: 20          # minutes without any sign of life before a running run is « bloqué » (20)
  port: 4317
```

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
but whose snapshot changes at each read is not frozen. The runs of a frozen or unreachable machine do not stay in flight for ever:
with no sign of life for `bloqueApres` minutes on the room's own clock, a run in flight is « bloqué » (« sans événement depuis
N min »), since its machine is no longer there to say so.

## Steps: what the route shows

The beacons of a route are the steps of the runs, never a fixed list:
- `Lancé`, `Session` and `Porte` belong to every `cadence run`; `Intégré` too, except for a run launched with `--sans-integration`.
  `Intégré` is ticked only once the run is integrated: a gate replayed after a refused integration puts it back to come.
- `Maquette` appears for a run that asked for a mockup.
- `Revue` appears for a run with a review loop (`run.loop`).

`cadence run` writes each step it enters, with its time, in the `etapes` field of its state (session, porte, revue, integration, fin).
A session that resolves a conflict at the rebase stays in the run's current step: at the integration, the plane stays on `Intégré`.
A step of another tool, such as a pre-reading by a lot engine, appears only when a source declares it (below).

A run's status:

| Status | When |
|---|---|
| en vol (green) | `en-cours`, its process alive, a sign of life less than `bloqueApres` minutes ago |
| attend (amber) | a question is waiting for an answer (`attente`), or a quota |
| bloqué (red) | red gate with no correction left, unresolved conflict, refused integration, failed session, no commit, cost cap, dead process, or `bloqueApres` minutes without a sign of life (also on a frozen or unreachable machine, counted by the room) |
| intégré (magenta) | integrated; its plane stays 15 min on the `Intégré` beacon, with its flash |

A sign of life is the last write of the run's state, lock or `--fond` log, or of the transcript of its Claude Code session. A session
that works writes, so a quiet hour of coding is not « bloqué ». A finished or stopped run stays on the page 24 h after its last sign
of life; a closed one (`cadence run --clore`) leaves it.

## More sources: `salle.sources`

A source is a log file, of which the room reads the last megabyte. **One line = time, type, machine, lot, text**, separated by tabs;
`#` starts a comment, and a malformed line is skipped:

```
2026-12-10T14:27:41+01:00	lance	tour	atlas-web:L212	launched by the engine
14:26	etape	tour	atlas-web:L212	Pré-lecture
```

- **heure**: ISO 8601, or `HH:MM[:SS]` for today, local time. Lines older than 24 h are left out.
- **type**: free (`lance`, `question`…). The type `etape` declares a step named by the text: it enters the chain of the run with the
  same machine and lot, at its time.
- **machine**: the name of a declared machine; `-` or empty takes the source's `machine`.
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

## The ladder of projects

The ladder lists the projects of the folder in `priority:` order, then by name. Each one gets a bar of its commits over the last 30
days, a plane mark when a run is in flight (in the colour of its status), and the count of runs integrated today.

## Movement

- **One row per plane.** Each run in flight on a machine has its own row above the route, the oldest launched right above it. It keeps
  that row as long as it is on the map; a new run takes the first free row. Planes never swap rows.
- **A trip, not a jump.** When a run enters a step, its plane slides along its row to the new beacon in 0.6 s, and its trail,
  which always starts at the `Lancé` beacon, grows with it.
- **The flash comes on arrival.** A run integrated while the page is open slides to `Intégré`, then flashes. Choosing another
  run meanwhile does not cut the flash. Two runs integrated at once each make their trip.
- **Nothing jumps.** A route reserves its rows (`creneaux`, else 5, 26 px apart) and never shrinks while the page is open; it grows only when
  a run arrives beyond them. The alert line is always there, calm (« Aucun run bloqué ») or red, at the same height, whether one
  run or five are blocked: the oldest is shown whole, the others named after it, each one clickable. « À bord » keeps its height
  whatever run it follows: its chain is one row that scrolls sideways when it is too long. On a phone, each machine card
  reserves its lines the same way.
- **Columns from the start.** The map shows the whole chain of `cadence run` from the first view (`Lancé`, `Maquette`,
  `Session`, `Porte`, `Revue`, `Intégré`): a run entering `Revue` moves no other plane. A step outside it (`QA`, a step declared
  by a source) gets its column when a run has it, and keeps it.
- **One line per label**, above its plane as in the v2 mock-up: the lot, then the step and the time (or `BLOQUÉ`). It never
  crosses the route or a trail; a remote machine that cannot be read, or whose state is frozen, says so under its route.
- **Never under a neighbour.** A label passes neither under another plane nor under what surrounds it (its halo, the disc of a
  blocked run, the rings of an integrated one): it starts after the one that covers its start and stops before the next, cut
  with « … »; hovering a cut label shows its whole text. It never leaves the map either.
- **The time on a plane** is the time in flight since launch (« porte · en vol 12 min », « < 1 min » at first); the time in the
  current step is in « À bord ».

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

`salle-des-machines.gif` (with `salle-des-machines.png`, its still image for readers who ask for reduced motion) was filmed on real
runs: four `cadence run` in four throw-away projects, on two machines named by the `salle:` key (`laptop`, read locally, and
`workstation`, read from a file as `cadence salle --etat` writes it). Only the Claude Code session was stubbed: it waits a few seconds
and commits a file. Gates, corrections, integrations and the red gate with no correction left are those of `cadence run`, and every
movement of the GIF is a step that a run wrote. 28 s, about 3 images per second, 880 px wide, under 500 KB.

## Narrow screens and checks

Under 600 px, each machine becomes a card: a row of beacons, then one line per run (plane, lot, step, time). Labels never
overlap. The tests measure the labels in a real headless browser (`getBoundingClientRect`) at 1440, 390 and 320 px, and check that
the page never scrolls sideways (`test/salle-l1126.test.ts`); they push views one by one and measure each trip and each block
at 1440, 700 and 390 px (`test/salle-mouvement-l1126.test.ts`), and each label against every other plane and what surrounds it
at the same widths (`test/salle-passe4-l1126.test.ts`). On a phone, a name or a status too long for its line is cut and keeps its
whole text as its title. `?une-fois` reads the room once without the live stream, for screenshots.
