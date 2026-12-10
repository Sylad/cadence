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

With no event, nothing moves. A blocked run shows in three places at once: a red banner under the title, the red « bloqué »
figure, and a red plane with its blocked time on the map.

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
    - { nom: autre, lire: commande, commande: "curl -s http://autre:4317/vue-etat" }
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
| `commande` | any command that prints what `cadence salle --etat` prints |

A remote machine is read every 10 s. Out of reach, its route turns amber and dashed, with the error and the time of its last good
read. The other machines stay on the page. A wrong `salle:` key fills the whole page with the error and the path of the key.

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
| bloqué (red) | red gate with no correction left, unresolved conflict, refused integration, failed session, no commit, cost cap, dead process, or `bloqueApres` minutes without a sign of life |
| intégré (magenta) | integrated; its flash stays 15 min on the `Intégré` beacon |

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

Each line appears in the log of the page, next to the events of the runs.

## The ladder of projects

The ladder lists the projects of the folder in `priority:` order, then by name. Each one gets a bar of its commits over the last 30
days, a plane mark when a run is in flight (in the colour of its status), and the count of runs integrated today.

## The GIF of the README

`salle-des-machines.gif` (with `salle-des-machines.png`, its still image for readers who ask for reduced motion) was filmed on real
runs: four `cadence run` in four throw-away projects, on two machines named by the `salle:` key (`laptop`, read locally, and
`workstation`, read from a file as `cadence salle --etat` writes it). Only the Claude Code session was stubbed: it waits a few seconds
and commits a file. Gates, corrections, integrations and the red gate with no correction left are those of `cadence run`, and every
movement of the GIF is a step that a run wrote. 28 s, about 3 images per second, 880 px wide, under 500 KB.

## Narrow screens and checks

Under 600 px, each machine becomes a card: a row of beacons, then one line per run (plane, lot, step, time). Labels never
overlap. The tests measure the labels in a real headless browser (`getBoundingClientRect`) at 1440, 390 and 320 px, and check that
the page never scrolls sideways (`test/salle-l1126.test.ts`). `?une-fois` reads the room once without the live stream, for
screenshots.
