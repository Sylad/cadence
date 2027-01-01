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
cadence salle --ouvertures  # how many times the page was loaded, per day (opening log, below)
```

The server listens on 127.0.0.1 only, and answers only a request whose `Host` header names it (`127.0.0.1:<port>` or
`localhost:<port>`): a web page whose domain name is pointed at 127.0.0.1 (DNS rebinding) gets 403 and reads nothing. The list of
projects is read again every 10 s: a project created while the room runs appears without a restart; a list that loses a project or
changes their order is taken only when the next read gives the same one (a `cadence.yaml` caught while being written removes nothing),
and a read that fails keeps the list. Through an ssh tunnel, forward the same
port (`ssh -L 4317:127.0.0.1:4317`), or the `Host` header no longer names the room. It reads every 2 s and pushes the page only when something changed. The page loads nothing from
the network: its script, its style and its fonts come with the package. The fonts are B612 and B612 Mono, and Staatliches and
Hanken Grotesk for the new page (`/neuve/`, below), all under the SIL Open Font License (`templates/salle/polices/OFL*.txt`). It works behind a proxy and offline.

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
  seuils: { delai: 480 }   # red zones of the figures (« Figures » below)
  complement: { commande: "my-tool etat --json" }   # what the logs do not say (« Complement » below)
  bloqueApres: 20          # minutes without any sign of life before a running run is « bloqué » (20)
  port: 4317
```

The places of a machine are those the engine fills (L1297). Two engines write them: the `moteur:` key ([moteur.md](moteur.md)), `places`
of its machine, and the record an engine script keeps in the projects folder, `.cadence/places-releve.tsv` — one line per pass and per
machine, tab-separated fixed fields: time in seconds, machine, places taken, places, then what the engine did (not read). The last whole
line of each machine counts; a line of another shape, or a last line not finished yet, is ignored. The key comes before the record for
the machines it names, and the repository the room is launched from before the projects folder. The engine machine is the one whose
name is the machine's `nom`, else its `hote` (without `user@`), else, for the local machine, the name of this computer. `creneaux` is
used only when no engine names the machine; zero places are shown as zero. They are read again every 10 s while the room runs: a
change is taken once two reads in a row say the same, a file that cannot be read changes nothing. A `moteur:` key that is malformed
when the room starts does not hide the record: the room says so once on its error output and shows the places of the record until the
key is fixed. The record is only written while the engine passes: once the engine is stopped, its last line still counts, whatever its
age (the page does not say how old it is).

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
turns amber and dashed, with the error and the time of its last good read (below, « A machine that cannot be read »). The error says what
happened: the command's own message (`ssh: connect to host … Connection refused`), `pas de réponse en 30 s`, `coupé pendant la
lecture (N octets reçus)` when the connection dropped in the middle of the answer, `réponse tronquée ou illisible` when the
answer is not whole. An answer that arrived whole is read even if the connection dropped right after it. A `fichier` read while
it is being rewritten is read again 300 ms later before being called unreadable. A wrong `salle:` key fills the whole page with
the error and the path of the key.

A machine that stops writing its state (a closed laptop, a sync that stopped) leaves a file that still reads. Past 5 minutes, a
snapshot that no longer changes is called frozen: the route turns amber and dashed, « figée depuis 14:27 » under it and « 1 figée »
in the title, and its runs in flight say « lue à 14:27 » instead of a flight time that keeps growing. A machine whose clock is late
but whose snapshot changes at each read is not frozen. The runs left from the last read of a frozen or unreachable machine are
never « bloqué » for their age: a healthy run lasts 93 to 124 min without a sign, and it is the machine that is no longer read, not
the run that stopped. They stay as they were read, in outline, until the machine is read again.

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
| en vol (green) | `en-cours`, its process alive, a sign of life less than `bloqueApres` minutes ago — or, in its gate, less than its commands' delay ago (1 h 30, longer when the gate runs on fewer workers: up to 2 h, L1214): past `bloqueApres` its label says « porte en cours depuis N min » |
| attend (amber) | a question is waiting for an answer (`attente`), or a quota; a question older than 2 h leaves the sky and stays under the question icon of the header (« question posée depuis hier 19 h 12 · hors place », below) until it is no longer alive (« Questions of runs », below) |
| bloqué (red) | red gate with no correction left, unresolved conflict, refused integration, failed session, no commit, cost cap, dead process, or `bloqueApres` minutes without a sign of life (in its gate, the time its commands are given: 1 h 30, or the longer delay the gate noted, L812, L1214), counted by the machine that runs it — never by the room for a machine it no longer reads |
| intégré (magenta) | integrated; its plane flashes on the `Intégré` beacon and leaves the sky 2 min later |

A run stopped in `sans-commit` says why under its plane, read from the detail of its state (L1236): « la session n'a rien commité »
when the branch has no commit, « la session laisse 1 fichier(s) non commité(s) : reste.txt » when it committed but left work out of
its commit — « la correction », « la passe de revue » or « la reprise du contrat » instead of « la session » when that pass left it.
A state written before L1236 has no such detail and keeps « la session n'a rien commité ».

A sign of life is the last write of the run's state, lock or `--fond` log, or of the transcript of its Claude Code session. A session
that works writes, so a quiet hour of coding is not « bloqué ». A gate writes nothing while its tests run (more than 20 min on a busy
machine): a run in its gate is « bloqué » only after 1 h 30 without a sign of life, or as soon as its process dies. On a loaded machine the gate gives its
commands up to four times longer (fewer test workers, L812) and notes that delay in the run's state when it starts (`delai_ms` on its « porte »
step): the room then waits that long — a run quiet for 95 min under a 2 h delay is in flight, « bloqué » from 2 h on (L1214). A finished or
stopped run stays on the page 24 h after its last sign of life, 72 h when it stopped on the way (its lot still waits for someone, L1347); a closed
one (`cadence run --clore`) leaves it.

A run handed back to the lead (red gate, conflict, failed session…) that no process holds any more stays red in the sky for 12 h after
its end. Then it is a stopped run: out of the sky, in the folded line « runs arrêtés » (L1297). A run whose process is alive never is.

## More sources: `salle.sources`

A source is a log file, of which the room reads the last 8 MiB once, then only the lines added to it (L1382). **One line = time, type, machine, lot, text**, separated by tabs,
or an engine's line with spaces, `2026-12-10 11:16 LANCÉ [machine] project:lot text` (the word in capitals is the type; `REVUE` and
`LIVRÉ` lines feed the `Revue` and `En prod` columns and the counters of the day);
`#` starts a comment, and a malformed line is skipped; so is a line whose day or hour does not exist (`2027-02-29`, `24:00`), and a line dated more
than 5 min ahead, until its time comes (L1347):

```
2026-12-10T14:27:41+01:00	lance	tour	atlas-web:L212	launched by the engine
2026-12-10 14:26	etape	tour	atlas-web:L212	Pré-lecture
```

- **heure**: the full date, ISO 8601 or `YYYY-MM-DD HH:MM[:SS]` in local time; `HH:MM[:SS]` alone is read too, but counts only
  when a date line dates it (below). Lines older than 24 h are left out of the page's log and
  of the counters of the day; the figures (below, « Figures ») and the places (below, « Places ») still read them.
- **type**: free (`lance`, `question`…); those that say where a lot is are below (« Line types »). The type `etape` declares a step named by the text: it enters the chain of the run with the
  same machine and lot, at its time.
- **machine**: the name of a declared machine; `-` or empty: no machine. A line is never given the machine of its source (an engine
  running on one machine writes the lines of all of them).
- **lot**: `project:lot`, the lot alone, or `-`.
- **texte**: the rest of the line.

Each line appears in the log of the page, next to the events of the runs. The room reads whole lines only: a last line still being
written waits for the next read. An unreadable source (missing, a folder, no right to read) gives one `source` line, dated from
when its message appeared: read again every 2 s, it stays the same line and pushes nothing to the page; the title counts it
(« 1 source illisible ») as long as it lasts, even past 24 h, and the log keeps it at the top, even under 200 newer events.
**Write the full date on each line** (`2026-12-10 14:27`, or ISO): such a line is dated for good, wherever it sits in the file.
A line with a time only (`23:58`) has no date of its own, and the room does not guess one. It is dated for good in one case:
a **date line**, `2026-12-10` alone on its line (or `# 2026-12-10`), comes before it in the part of the file that is read, and
its hour does not go back under that date line. An hour that goes back (`14:15` after `14:30`) is still of that day when the next
day at that hour had not come yet when the file was last modified: it can only be a line written late.

Every other time-only line is a **time alone**: no date line before it (none in the file, or the part read starts after
it, or the first date line was added below it), or an hour that goes back under a date line once the next day has come (written
after midnight, or written late: the room cannot tell). A time alone **stays in the log of the page**, shown with its hour, which
says so on hover; it enters **no counter of the day** (« Lancés aujourd'hui », « intégrés », « revues »), **no step of a run** and
no « À bord » box or log. Its place in the log is the only thing the room works out, each line on its own, so a line written late
moves no other: with no date line at all, the last time it was that hour when the file was last modified (up to 10 minutes ahead
of the file is accepted, for clocks a little off; a log written yesterday at 09:00 and read today at 10:00 holds a line 25 h old,
left out); before the first date line read, the day before that date; under a date line, the day after it. A machine whose
cadence is older than this rule exports its lines without the mark: they count as dated.

A step declared by a source goes to one run only: the last run of that lot launched at most 10 minutes
after it (the engine picks the lot, then launches), on its machine when the line names one, on any machine otherwise; two runs of a
lot never share it, on one machine or on two.

Every other line (`REVUE`, `LIVRÉ`, a question…) belongs to the last run of its lot launched before it, on its machine when the
line names one: only `LANCÉ` and `etape` lines get the 10 minutes ahead. « À bord » shows the lines of one run only, up to the
launch of the next run of the same lot. A line written once but read twice (two sources, or a local log also exported by a remote
machine) is one line: same time, type, machine, lot and text, and same rank among the identical lines of its file. Two identical
lines of one file are two events (two real `LANCÉ` of one lot on one machine in the same minute count for two): each reader of the
file numbers them the same way (field `fois` of the second and next ones in `cadence salle --etat`). An ISO time with `Z`, an offset or milliseconds is read at its instant.

## Figures: `chiffres` and `salle.seuils`

The view sent to the page (`/vue`, `/flux`) carries `chiffres` (L1298, D-134): numbers counted from the whole lines of the sources declared
**here**, up to 30 days back (L1382). The page does not draw them yet. The lines of a remote machine are not counted: it exports 24 h only,
which would distort the past days, the first reviews and the delays. Each value is a measured number or `null`, **never 0 for « not measured »**: a day
without a single line is `null`, a day with lines and no integration is 0. The day is the local day. A line counts as its word whether or
not it ends in `-AUTO` (`INTÉGRÉ-AUTO`, `LIVRÉ-AUTO`); `INTÉGRÉ-ÉCHEC` is not an integration, here or in the header. A time alone (above) counts nowhere.

| Field | What it counts |
|---|---|
| `integres` | `n`: lots whose first `INTÉGRÉ` line is of today; `record`: the best of the 29 days before today, with its day (a tie: the latest). The lots of a batch (`lots` of a run) count with the lot that carries them, except one that left it ([Calculations](#calculations)) |
| `premierCoup` | among the lots whose first `REVUE` line with a verdict is of today, integrated or not, `n` that it says « conforme », out of `sur`; `pourcent`. A batch counts once, by the lot that carries it; a lot with a review of its own counts on its own |
| `delai` | median minutes, for the lots first integrated today, from the first `LANCÉ` to the first `INTÉGRÉ`, over `lots` lots; a lot whose `LANCÉ` was not read is left out |
| `attenteRelecture` | over the last 24 h, median minutes from the line that sent the lot to review (`FINI`, `A_REVOIR`, `RÉPONDU` or `RE-REVUE`, the last one written) to its `REVUE`, over `relectures` reviews; each such line serves one `REVUE`, and a new `LANCÉ` drops it |
| `etapes` | lines of the day: `lances`, `relus`, `conformes`, `renvois` (`relus` - `conformes`); `integres` (as above); `misEnLigne`: distinct projects with a `LIVRÉ` line |
| `parJour` | 14 days, today last: lots first integrated each day (30 days: `performance`, below) |
| `parProjet` | lots integrated per project over those 14 days, largest first, and `depuis`, the first day counted; `projets` is `null` when lots were integrated and none names a project |
| `enLigne` | the last `LIVRÉ` line of the day of each project: `projet`, `heure`, `sha` |
| `livraisons` | `n`: `LIVRÉ` lines of today, one by one; `hier`: of yesterday (`null`: not measured); `liste`: `projet` (empty when the line names none), `heure`, `sha` when it is written |
| `couts` | what the runs ended today cost, by step: see « Calculations » |
| `depuis` | the time of the first line read |

The verdict of a `REVUE` is read at the start of its text, or right after `(branch sha) :`; « indécis » is not a verdict (L1347), and a
line without a verdict there is out of `premierCoup`. A lot that one source writes alone (`L1`) and another with its project counts once. The lot field names a project by what comes before its `:` (`project:lot`), or, without
`:`, when it is a project of the folder or one of its worktrees; a lot written alone names none, and no project is made up from it (the lot is
still counted). A `LIVRÉ` line names its project by its lot field, or by its first word (after a declared
machine) when that is a project of the folder; a `LIVRÉ` line of the day that names none makes `misEnLigne` `null`, and `enLigne` too when no
other does. `sha` is read at its place, never guessed from the look of a word: the `sha=<sha>` field of the text, else, on a line without
a lot, the word after the project (`LIVRÉ-AUTO cadence dcc94ad : …`); 7 to 40 hexadecimal characters, cut to 9, else `null`.
When a log is larger than the 8 MiB read, its first
day is incomplete: its lines leave the counts of that day, and `parProjet.depuis` starts the day after when that log writes `INTÉGRÉ` lines.
When a declared source cannot be read, or gives only a part of the day, a 0 counted on the other ones is not measured: it is `null`, what they did
count stays, and `integres` is never red while a source cannot be read.

`integres`, `premierCoup`, `delai` and `attenteRelecture` also give `rouge` (true in the red zone) and `borne` (the thresholds applied), set by
`salle.seuils`, whole numbers all optional:

| Key | Default | Red when |
|---|---|---|
| `integres` | 10 | fewer lots than this % of the record (0 to 100)… |
| `integresDes` | 14 | …from this hour of the day on (0 to 23) |
| `premierCoup` | 40 | under this % (0 to 100)… |
| `premierCoupDes` | 5 | …from this number of lots on |
| `delai` | 480 | this many minutes or more |
| `attente` | 60 | this many minutes or more |

A wrong value or an unknown key is an error that names it (`cadence.yaml : salle.seuils.delai doit être un entier ≥ 1, pas 0`): as for any error of
`salle:`, the page shows it and the room runs without its configuration. The figures are counted again only
when a source or the minute has changed. Tested by `test/salle-chiffres-l1298.test.ts`.

## Complement: `salle.complement`

`salle.complement: { commande: "…" }` (optional, L1298) names a command, run by `sh -c`, that prints what no log says, as JSON. Every field is optional:

```json
{ "machines": { "tour": { "prises": 3, "places": 3, "temperature": 86, "ecartee": "too hot" } },
  "suivre": [ { "titre": "Sort", "lot": "atlas-web:L212", "etat": "in review" } ],
  "reste": 37,
  "questions": [ { "texte": "Which port?", "depuis": "2026-12-30T09:00:00+01:00" } ],
  "file": { "n": 12, "lots": [ { "lot": "L213", "projet": "atlas-web", "titre": "Filter" } ] },
  "travaux": [ { "nom": "Release", "machine": "tour", "colonne": "tests", "places": 1, "debut": "2026-12-30T09:10:00+01:00" } ],
  "moteur": { "etat": "arrete", "depuis": "2026-12-30T20:00:00+01:00", "raison": "night" } }
```

`file` is the queue, in the order it will be taken; `travaux`, work that holds a machine without being a lot (`colonne`: `code`, `tests`, `relecture` or
`correction`; without it, its places count but it has no card); `moteur`, a wanted stop of the engine (`marche` or `arrete`). A missing field means
« not measured »: nothing is deduced from it.

The view carries it as `complement`: `donnees` (the fields above), `lu` (when it was read), and `ecartes`, the fields of the wrong type,
left out and named by their path (`machines.tour.prises : nombre attendu`; a `depuis` whose day is not on the calendar, `2026-02-29`, is one
of them); an unknown field is ignored. The command runs outside the
server's thread, one at a time, at most every 30 s; after 20 s or 1 MB of output it is stopped with its children, and it stops by
itself a second later if the room was killed. When it fails or prints something else than a JSON object, the last good
value stays with its time for 2 min (2 min 30 while the reads succeed), then `donnees` is `null`; `echec` says why (`code 3 : …`, the last line of
its error output); a reason that differs from the last one by a single character is pushed to the page. Without the key there is no `complement`. Tested by `test/salle-complement-l1298.test.ts` and
`test/salle-complement.test.ts`.

## Places: where each lot is

The view says, for every lot, the one place it is in (L1347). The page at `/` does not draw it; the new page under `/neuve/` does (« The new page », below). One pure function decides,
`placeDuLot`; the columns, the totals, the sentence of state and « À regarder » all use its answer. The first rule that is true wins:

| Rule | Condition | Column |
|---|---|---|
| 1 | live run, in its code step, lot not refused when the run was launched | `code` |
| 2 | the same run, lot refused when it was launched | `correction`, active |
| 3 | live run, in its tests (or its gate) | `tests` |
| 4 | live run, in its review | `relecture`, active |
| 5 | the lot is integrated, and its first `INTÉGRÉ` is of today; with no declared source, a run integrated today on the main branch | `integres` |
| 6 | last telling line `RELECTURE` | `relecture`, active |
| 7a | last telling line: a missed entry (below) | `entree`, « ratée » |
| 7b | last telling line: a `REVUE` that is « conforme » | `entree`, « conforme » |
| 8a | last telling line `CORRECTION-SUR-PLACE` whose text starts with « lancée », « conflit seul » or « reprise » | `correction`, active |
| 8b | last telling line: a `REVUE` that is not « conforme », `CODEX-PROUVÉ`, `CORRECTION`, another `CORRECTION-SUR-PLACE`, `CORRECTION-SUR-PLACE-ÉCHEC` | `correction`, « en file » |
| 9a | last telling line: a `REVUE` without a verdict, `REVUE-ÉCHEC`, `REVUE-VIDE` | `relecture`, « relu sans verdict » |
| 9b | last telling line `FINI`, `A_REVOIR`, `RE-REVUE`, `REVUE-PERDUE`, `RÉPONDU`, `CORRIGÉ-SUR-PLACE` | `relecture`, « attend un relecteur » |
| 9c | last telling line `QUESTION` | `relecture`, « question » |
| 10 | the lot is in the queue (`file` of the complement, below) | `afaire`: counted, never a card |

- **Telling line**: a line that says something of the lot, knowing the ones before it. After an integration, only `LANCÉ` and `RELECTURE` open the lot
  again. A missed entry is `INTÉGRÉ-ÉCHEC` or `SUITE-ÉCHEC` of a lot whose last verdict is « conforme »; without that verdict, the line tells
  nothing. Neither does a `FINI` whose `rc=` is neither `integre` nor `0`, nor a `REVUE-PERDUE` right after a correction line.
- **Live run**: a line never ends a run in flight on a machine that answers. A telling line written later, `LANCÉ` and `QUESTION` apart, ends a run
  that is blocked or waiting, and a run in flight on a machine that is mute or frozen. A line of the same minute does not: which came first is
  unknown, the run stays.
  A stopped run that nothing took up (no later line, no later run, not in the queue, not settled by the plan) is said in « À regarder » for 72 h.
- **Age**: 72 h for rules 7a and 9c, 24 h for 6, 7b, 8a, 8b, 9a and 9b; beyond, the lot has no place. A lot that its plan says `done` or `dropped`
  has none either by these rules. A line without a sure day, or whose lot names no project, places no lot.
- **Several lots in one run**: one card, at the place of the first lot, named « L1 + 2 »; it counts as all its lots in the totals and as one place on the
  machine. A carried lot with its own later line or run has its own card.

The view carries:

| Field | What it holds |
|---|---|
| `lots` | the cards, sorted: `cle` (`project:lot`), names, `colonne`, `regle`, `actif`, `depuis`, `jusqua` (its time stops there), `machine`, `rang`, one `signe` and its `note`, `enTrop`, `refus` and `defauts` |
| `totaux` | lots per column; the sum of the cards, those the page hides included, is each total |
| `rivieres` | per machine: its lots, places, places held and free, and the line to write (« 4 lots, 3 places », « 2 lots, fermée », « lots inconnus ») |
| `afaire` | the queue without the lots already placed; `n` is `null` when nobody measured it |
| `phrase` | the sentence of state: `etat` (`lecture`, `arrete`, `coince`, `avance`, `arret`), `titre`, `detail` |
| `regarder` | what a human must look at, red first, whole texts: blocked or stopped lots, unread machines and sources, questions, missed entries… |
| `moyennes`, `performance`, `temps`, `journee` | see « Calculations » |

A run also carries `passages`, each stay in a step in the order the run wrote them (`etapes` keeps the first of each step), and a log event its `phrase`,
in plain words, when its type has one. `questionEntiere`, the whole question up to 4,000 characters, is in `--etat` and in `regarder`, not in the
runs of the view.

« En trop »: when the runs in flight on a machine hold more places than it has, the last launched are marked; never with places unknown or at 0.
A machine that has not answered for 30 s keeps its cards, marked « lu à HH h MM », and its places leave the total.

### Line types

Every type is optional: without them, the places come from the runs alone. An unknown type places no lot and has no sentence. Accents, case and the
suffix `-AUTO` do not matter.

| Type | Meaning |
|---|---|
| `LANCÉ`, `RELANCE` | a run of the lot starts; it is given up and will start again |
| `QUESTION`, `RÉPONDU` | the run waits for an answer; it is given |
| `FINI`, `A_REVOIR` | the run has handed its work back (`rc=` says whether it succeeded) |
| `VIDE`, `ARRÊT`, `ARRÊTÉ` | the run ends without a commit; it is stopped by hand |
| `RELECTURE`, `REVUE` | a review starts; its verdict, at the start of the text or right after `(branch sha) :` |
| `RE-REVUE` | the lot will be reviewed again |
| `REVUE-ÉCHEC`, `REVUE-VIDE`, `REVUE-PERDUE` | the review could not be done; it ends without a verdict; it vanished and will be done again |
| `CODEX-PROUVÉ` | a defect is proved by a command played again, before or without the verdict; the lot goes to correction |
| `CORRECTION` | the lot waits for a run to correct it |
| `CORRECTION-SUR-PLACE`, `CORRIGÉ-SUR-PLACE`, `CORRECTION-SUR-PLACE-ÉCHEC` | a correction without a new run: started or waiting; done; failed |
| `INTÉGRÉ`, `INTÉGRÉ-ÉCHEC`, `SUITE-ÉCHEC` | the lot is on the main branch; the entry failed; a step after the verdict failed |
| `LIVRÉ`, `LIVRAISON-PARTIELLE`, `LIVRAISON-BLOQUÉE` | a project is put online; in part; not at all |
| `REFUS`, `BLOQUÉ` | a launch is refused; a machine or a lot is blocked |

Tested by `test/salle-lots.test.ts`, `test/salle-phrases.test.ts` and `test/salle-parcours.test.ts`. The last one composes a frozen room,
`test/fixtures/salle-places/`, with the real server; `serveurDeVues()` (`test/salle-navigateur.ts`) serves it to a page under test, with the sign of
life and the answers of `/histoire` that the real server gave.

## Calculations

What the room computes from the lines of its sources (30 days) and from the past runs (14 days) of every machine (L1382). Nothing here is guessed: a
value that no source gives is absent or `null`, never 0. The page does not draw it yet.

**Past runs.** `cadence salle --etat` also prints `passes`: the runs ended or closed during the last 14 × 24 h, with their steps, their cost and their
end. The view does not carry them. A state file that has not changed is not read again. A machine whose cadence is older prints none: the time
of tests and the cost of its runs are unknown. A run whose state does not say when it ended is not in them.

**A run and its lines.** A `LANCÉ` line and a run of the same lot are one when they are 10 min apart at most, those of the same machine first. Without a
state, the run ends at its first `FINI`, `A_REVOIR`, `INTÉGRÉ`, `QUESTION`, `RELANCE`, `VIDE`, `ARRÊT` or `ARRÊTÉ` line. Of two copies of one run read on two
machines, the more advanced one counts.

**Steps.** Tests: the steps `Porte` and `Intégré` of a run. Code: the rest of the run. Correction: that rest when the lot was refused at launch, and
`CORRECTION-SUR-PLACE` to `CORRIGÉ-SUR-PLACE`. Review: `RELECTURE` to `REVUE`. Waiting: everything else, and the time from `QUESTION` to `RÉPONDU`.
A review or a correction on the spot that another telling line of its lot interrupts (`REVUE-ÉCHEC`, `CORRECTION`, a new `RELECTURE`…) ends there: the story
of the lot shows it, no mean counts it. A `CODEX-PROUVÉ` line ends a review only when no `REVUE` follows. A correction taken up again runs from its first line.

**A lot carried by a batch** leaves it when it has a telling line or a run of its own after the batch started, and when the carrier is launched again
alone: the integration of the carrier is then not its own.

| Field | What it holds |
|---|---|
| `moyennes` | per step, the exact mean (`minutes`) and the number of `mesures` over 14 × 24 h: one measure per run and step, one per review or correction in place, each started and ended the same day. Left out: a run that asked a question, that failed or was given up, or whose steps were not read. Under 5 measures a step is `null`; `moyennes` is `null` when every step is. A card is « lent » from twice the mean, with 10 measures and 15 min |
| `performance` | `jours`: 30 days with `integres`, `premierCoup` (`n` out of `sur`, `null` when no lot was judged) and `duree` (median minutes); `record`, as above |
| `temps` | where the time of a lot goes, in whole minutes that add up to the total: lots launched and integrated today (`fenetre` 1), or, under 5, the same over 14 days (`fenetre` 14); under 5 again, `groupes` is empty. One group for the project that took the most time, one, « Autres », for the others. A lot with a run whose steps were not read is left out |
| `chiffres.couts` | `code` and `correction`: `total` in dollars of the runs ended today, tests included, on `lots` lots, and `sans`, the runs without a cost (the total is then « at least »). The cost of a review is written nowhere: no field |
| `journee` | per declared machine, a bar for each run of the day: `fini`, `cours` (`fin` is `null`, or the last read of a machine that no longer answers), `inconnu` (neither an end nor a live run; left out when it started the day before) and `horslot` (work of the complement that is not a lot) |

**`GET /histoire?lot=<project:lot>`** tells one lot, from its first `LANCÉ` to its first `INTÉGRÉ` or to now: `passages` (`etape`, `debut`, `fin`, the
`cout` of a run on its first passage, `resultat` and `defauts` of a review), `total` (`duree` in minutes, `cout`, and `auMoins` when a part of the cost
is unknown), the whole `question`, how to resume (`reprendre`), and the `lots` of a batch. Waits of a minute or less are not written. A lot still
carried by a batch has the story of its carrier; one that left it, the runs of the batch, then its own. `404` `{"erreur":"lot inconnu"}`: nothing was read about this lot; `503` with the reason in `erreur`: nothing was read
about it while a machine or a source cannot be read. Like the rest of the room, the route answers on the local address only.

Tested by `test/salle-calculs.test.ts` (each expected value computed by hand, written beside it), `test/salle-passes.test.ts` and
`test/salle-parcours.test.ts`.

## The new page

`http://127.0.0.1:<port>/neuve/` is the page that replaces the current one (L1349). Until its last zones are there (the time of a lot, its story, the
day of the machines, the figures), both are served: the current page stays at `/`, and `/vue` and `/flux` keep their address at the root. Opening
either page counts in the opening log.

- **What it draws**: « À faire » feeds one river per machine; its lots cross Code and Tests, then fall into a basin with Relecture, Correction and
  Entrée. Everything comes from the fields of « Places » (`lots`, `totaux`, `rivieres`, `afaire`, `phrase`, `regarder`, `moyennes`, and the `phrase`
  of each event). The page counts nothing itself: it moves the time forward, and decides what fits.
- **A card**: lot, project, how long, short title, note. Its bar is the time already spent, and the white mark at half the card is the average of the
  step; without `moyennes`, no bar. A card whose place is held but which is under correction leaves « B32, en correction » on its row. Work that is
  not a lot, on no machine the room follows, is drawn in a last river, « Ailleurs ».
- **What fits**: from 1920 px wide the page does not scroll, if it is 900 px high at least (600 on a very wide screen). The longest river gives up rows first, free
  places before cards; « + n autres » then opens all the cards of the machine, yellow when one of the hidden ones needs a look. « À regarder » shows
  whole entries only, a question on 5 lines at most and the rest on 3; « et N autres », or « Tout lire » when a text is cut, opens them all in full. Under 1920 px the page scrolls; under 1440 px the zones are stacked. The thresholds follow the
  text size of the browser.
- **Live**: the seconds run, and « Arrêter le mouvement » stops them with the water (kept in the browser, `salle.mouvement`), as the system setting for
  reduced motion does; the hour still moves on each minute. After 20 s without any message, « Coupé depuis 13 h 03 »: the last data stay, nothing moves,
  and the page connects again by itself. A hidden page closes its stream. An update does not recreate a card that did not change: focus and scroll stay.
- **Keyboard and touch**: the card of a lot is a button (Enter or Space chooses it). The full title is in a bubble, on hover, focus and touch. Esc closes the
  bubble, then the detail, then drops the choice.
- **Nothing invented**: before the first read there is no number; an unknown value is « – » or « non mesuré »; when the complement fails, its values
  carry the hour they were read.

The files are in `templates/salle/neuve/`: `zones.mjs` and `cartes.mjs` (HTML from the view), `rangees.mjs` (layouts and rows), `eau.mjs` (the water,
drawn from the real boxes), `accorder.mjs` (updates in place), `flux.mjs`, `bulle.mjs`, `detail.mjs`, `salle.js`. Tested by `test/salle-neuve.test.ts`,
and by the acceptance tests of the screen sheet: `CADENCE_ACCEPTATION=1 npx vitest run test/salle-acceptation -t "critère [0-9]+a"`.

## A machine that cannot be read

**The runs of a machine come only from its own state**: the state files read on it, or what its `cadence salle --etat` answers (the
runs of `cadence run --liste`). The engine's log, like every source, feeds the log of the page, the counters of the day and the
steps it declares; it never creates, removes, blocks, replaces or suspends a run. `REVUE`, `LIVRÉ` and `etape` lines may move a
run forward through the steps that come after the end of the run (`Revue`, `Intégré`, `En prod`), which the state of the machine does
not know: they add a step to the chain of a run that its machine has given, and they never create, remove, block or replace a run.

When the room cannot read a machine (`ssh` refused, `cadence` absent on it, a version of cadence without `salle`…), it says so and
guesses nothing:

- The margin of the route says « non lue depuis HH:MM » (its last good read, else the first failure in a row), and a grey banner
  under the title names the machine: « non lue depuis HH:MM — <reason> », the reason in a few words (« ssh : cadence absent »,
  « version de cadence sans salle (à mettre à jour) » for a cadence that answers « outil inconnu : salle »). When that time is not
  today, both say the day, with the words of the planes: « non lue depuis hier à HH:MM », « non lue depuis le 11/12 à HH:MM »; two
  machines unread since the same hour of two different days have each their line in the banner.
- A machine that has not answered its first read yet (« lecture… » in its margin) counts as unread: until it answers, the page
  says « runs en vol (machines lues) » and never a bare « Aucun run en vol ».
- A local machine whose state folder (`.cadence-run`) cannot be read (no right to read, not a folder) is unread too, « lecture :
  … illisible », instead of a fresh empty list; `cadence salle --etat` then fails with that line. In the room, a
  missing folder is no run; `--etat` fails when none of the folders it reads has one (L1347): a wrong `dossier` must not say « no run ».
- A machine never read has an empty sky that says « runs inconnus : machine non lue » (on a phone, the same words in its card). No
  plane is drawn from the log, and the banner ends with « runs inconnus ».
- A machine read before keeps the runs of its last good read, marked: outline planes with a dotted halo, labelled « lue à HH:MM »
  (« lue hier à HH:MM » past midnight). They keep the state they were read in; nothing is deduced from their age: they never turn
  « bloqué », never fold for their age, never leave for a line of the log. They glide no more, and « À bord » says « en cours à la
  dernière lecture ». A run read finished stays a finished run.
- What was read still folds them, as on any machine: a run read stopped (its process dead) is in the folded line, and a run read
  « bloqué » or waiting leaves the sky as soon as a newer run of its lot is read on any machine, folded as « relancé à HH:MM »; a
  run read in flight is never replaced (two planes). The folded line shows the command of the run (below, « The command of a folded
  line »), such as `cadence run --clore <id>`, to run on the machine of the run: typed here, it does not reach it. A question read
  more than 2 h ago is under the question icon, « · lue à HH:MM », not in the sky.
- « Runs en vol » counts the runs of the machines that are read, and its label says so: « runs en vol (machines lues) ».
- A frozen machine (above) is treated the same way: « figée depuis HH:MM — son état n’est plus réécrit », its runs in outline
  « lue à HH:MM », or « runs inconnus : machine figée ».

At the next good read, the machine shows what it answers, as any other. A run in flight read on its machine is « bloqué » only by
that machine's own count (`bloqueApres`, above).

When `cadence` is not on the `PATH` of a non-interactive `ssh` (the usual cause of « ssh : cadence absent »), read the machine with
`lire: commande` and the full path:

```yaml
    - { nom: tour, lire: commande, commande: "ssh -o BatchMode=yes tour /home/me/.npm-global/bin/cadence salle --etat" }
```

`cadence salle --etat` prints the runs of this machine (a run that carries several lots, `cadence run --avec`, has them all in `lots`, the one of `lot` first; L1346), its past runs of 14 days (`passes`, L1382) and the lines of its sources of the last 24 h, all of them: the room that
reads it adds them to its log and its counters.

The project of a run is the main repository written in its state (key `depot`), when it is a project of the folder (L1139). For an older state, and for a
line, it is the one it names: a project of the folder, or the main repository of a worktree of one of them (read in
git: `cadence-L1126_t1`, a worktree of `cadence`, is `cadence`); a worktree already removed by its name, when it is a project of the
folder followed by the lot, without the `.<machine>-` prefix and the `-lead` and `--passe-<n>` suffixes (`atlas-web-Q4_admin-6-lead`
for lot `Q4/admin-6` is `atlas-web`; `cadence-L1126_t1` for lot `L1126/t2`, a sibling task, is `cadence`);
never a project whose name it merely starts with (`atlas-web-admin` stays `atlas-web-admin`). « Lancés aujourd'hui »
counts every `LANCÉ` line of the day, plus each run read that no such line names (same lot, 10 min apart at most): a lot launched
twice counts twice, and the count is the same whether its machine is read or not. Two `LANCÉ` of one lot in the same minute on two
machines are two lines: a line read through several machines counts once only when its machine is the same.

## The page, zone by zone

- **Title and counters**: « N machines, M projets… » from the config and the folder; four counters, always shown: runs in flight
  (live runs only: a stopped run is not in the sky), launched today, integrated today, reviews today. « Intégrés seuls » counts what
  reached the main branch (L1297): each `INTÉGRÉ…` line of the day, and each run integrated on the main branch (`origin/HEAD`, else
  `main` or `master`) that no such line names. A run carried to the branch of its lot does not count, nor one whose state does not
  say its branch (a machine with an older version); the `integresAujourdhui` of each project in the view counts the runs the same way. « Today » starts at local
  midnight; a run or a line seen by two machines or two sources counts once.
  Under the subtitle, the day's counter of the projects folder (L1186, D-70): the line of [`cadence lead jour`](lead.md#lead-jour),
  the same as the cadence-hud band, run in a child process (counting 27 projects takes about 5 s of git, the page is never held
  up meanwhile). It is read again when a plan or a Git reference it counts from has changed, at most every 30 s (L1347: a
  process each time), every 10 min in any case, and at once when the day changes. A failed reading keeps the line of the
  same day with « lu à HH:MM »; yesterday's line is never shown as today's. Each of its numbers counts lots, and the line says so
  (« en lots », L1329): « poussés sur le distant » is the closed lots, whatever the day they were closed, whose work reached the remote
  branch today. The figure `misEnLigne` (above) counts projects put online: the two numbers are not comparable.
- **Questions of runs** (L1189, D-71): a question of a run is for the lead, not for whoever watches the room. No banner, no amber text:
  a grey icon « ? N » next to the title, N the runs waiting for an answer or a quota; it is absent with none. Only live
  questions count (L1297): not one whose lot was launched again (even by a run since closed or gone from the page; a run interrupted then
  closed without integration did not take the lot over), nor one whose lot
  the plan closed or dropped on a later day — or on the day of the question, from the next day: the plan only has the day of the
  closure, so on that day the question stays; a question whose state notes no time (an older version wrote it) leaves the day after
  its lot was closed (L1329) —, nor one older than 14 days (« question sans réponse depuis le 04/12 à 15 h 41 »): these
  are in the folded line under the sky. When two machines hold the state of the same run (same identifier, project, lot and launch
  time: the identifier alone, a second and a PID, may repeat from one machine to another), the older copy that still says « question »
  or « bloqué » is ignored: by the times written in the state (its end, its question), not by the date of the file; only a run in
  flight, which writes no time when it resumes, wins by its last sign of life. The age of a
  question is the time its state notes, not the last write of its files, and it runs on a machine that is frozen or no longer read too:
  a question past 14 days there leaves the count as well. Its bubble lists them,
  the oldest first, each with its text (« question posée depuis le 04/12 à 15 h 41 · hors place ») and the command to answer. The
  bubble opens on hover, on keyboard focus and on a click (touch), and `aria-expanded` says whether it is shown; a second click, a
  click elsewhere or Escape closes it (focus goes back to the icon). Escape does nothing while the bubble is closed: typed elsewhere,
  it never keeps the bubble from opening at the next hover or focus. A new view does not close it nor move the focus, even when
  another question is answered or the order changes; when the run that has the focus is answered, the focus goes to the run that
  followed it (or the one before). A run clicked in it is followed in « À bord ». Elsewhere a question is said in grey: the label of
  its amber plane, its line on a phone, the word « QUESTION » of the feed; past 2 h it is neither in the sky nor in the phone list.
- **The sky**: one route per machine, its name and `description`, the columns above; 470 px for three machines at 1440 px.
  A plane is named `project:lot` (the project of the repository, never the name of a worktree) and its colour follows its step
  as in the mock-up: green from `Lecture` to `Tests`, amber at `Porte` and `Revue`, magenta at `Intégré` and `En prod`; red only
  for a blocked run that waits for the lead (red gate, conflict, refused integration…, « bloqué depuis N min »). A stopped run
  (its process interrupted or dead, or handed back more than 12 h ago with no process, L1297) is neither in flight nor in the sky: it is in the folded line under it (« arrêté vers HH:MM »),
  as is a stopped or waiting run whose lot was launched again (« relancé à HH:MM »). On another day than today, the line says it
  (« arrêté hier vers 22:56 », « relancé le 26/12 à 09:00 »). A route keeps room for its margin, even with
  one or two rows: its name above the line, its description, or instead its state, below.
- **« À bord »**: the run launched last, or the one clicked. Six boxes (Moteur, Session, Porte, Revue auto, IA locale,
  Lead) on one row, each done, running, red or waiting (the striped bar of the running box slides slowly to the right, one pattern
  every 1.5 s, still when reduced motion is asked or the machine is no longer read); a box without a source is absent: « IA locale » is there once a line names a pre-reading and its file
  (`pré-lecture …: diff-….md`). A gate that went red while its session corrects it is red, « rouge · correction en cours » (« rouge · à rejouer »
  when the correction stopped or waits), never done; replayed, it is the running box again (L1259). Under them, the last 4 lines
  of this run, each named by the box that wrote it (Moteur, Session, Porte…). The engine's lines of a remote machine (`--etat`)
  open the Moteur box and « lancé par le moteur » as local ones do.
- **Fil de bord**: the last 12 events, one line each (cut with « … », whole on hover).
- **L'océan**: the commits of each project over the last 30 days, sorted by commits, most first (ties: the order of `priority:`;
  a project whose git cannot be read, « — », comes last). In the header of its card, « Trier : commits · priorité » switches to the
  order of `priority:` and back. The choice is kept in the browser (localStorage, key `cadence.salle.tri-ocean`); with none kept,
  commits. The active button is underlined and carries `aria-pressed`; each button is at least 28 px high and wide.

| State | What the page shows |
|---|---|
| no run | the routes, and « Aucun run en vol » under the sky; with a machine not read, « Aucun run en vol sur les machines lues · runs inconnus sur <machine> »; with none read, « Runs inconnus : aucune machine lue » |
| machine not read or frozen | dashed amber route, « non lue depuis HH:MM » / « figée depuis HH:MM », a grey banner with the reason; its sky says « runs inconnus : machine non lue », or shows its last read as outlines « lue à HH:MM » (below) |
| question | amber plane, its label « question posée · hors place » in grey; a grey icon « ? N » next to the title, its bubble lists each question with the command to answer (above, « Questions of runs »); past 2 h, the icon only (out of the sky and of the phone list) |
| blocked, handed back less than 12 h ago or its process alive | red plane in the sky, « bloqué depuis N min » |
| stopped (process interrupted or dead, or handed back to the lead more than 12 h ago with no process) | out of the sky, in the folded line « N runs arrêtés », « arrêté vers HH:MM » |
| stopped and blocked, its lot decided by the lead since (`raf apres` to a date to come or an open lot, review « conforme » or « non conforme » dated after the stop, lot done or dropped), or its lot integrated (L1329) | grey, out of the sky, in the folded line: « mis de côté jusqu'au 30-12 », « mis de côté jusqu'à L42 », « revu le 17-12 à 17:23 (non conforme) », « lot clos le 18-12 », « lot abandonné au plan », « lot intégré le 31-12 à 09:27 », « lot intégré (état « teste » du plan) »; a stopped run whose lot nothing decided stays red « bloqué depuis N h » (see [decided lots](#decided-lots)) |
| blocked or waiting for quota, no sign of life for more than 24 h | out of the sky, in a folded line under it with the command of the run (below); a question never folds at 24 h (past 2 h it is under the question icon only); it folds after 14 days (L1297), like any stopped or waiting run once its lot is launched again (« relancé à HH:MM »), or once the plan closed or dropped its lot on a later day, or the day of the question once that day is over (« lot clos le 18-12 ») |
| no source for a box or a column | the box or the column is absent |
| loading | grey shapes for 1 s at most, then « connexion… » |
| server lost after the first view (`cadence salle` stopped, machine asleep) | the page stops at that instant: planes and durations no longer move, the counters are those of the last view, everything stays clickable; an amber banner at the bottom right says « Connexion au serveur perdue à HH:MM:SS … »; when the server is back the browser reconnects by itself, the banner leaves and the page resumes at the server's time |
| wrong `salle:` key | the error and the path of the key, instead of the page |

**The command of a folded line** (L1297) is one `cadence run` accepts for that run, as its machine says (`nettoyage` in
`--etat`): `cadence run --clore <id>` (« — nettoyer : »); for a run that takes up again, which `--clore` refuses — a question, a
quota, a process interrupted or dead — its `--reponse` (« — répondre : » for a question, « — reprendre : » otherwise), or for a
launch interrupted before any session, the same `cadence run` again; none while a process holds the run (« son processus tourne
encore »), nor to take up again a run whose lot was launched again or decided since (« rien à lancer »: it would redo that
work). A machine with an older version does not say it: a waiting or interrupted run takes up again, a silent one is held.

## Movement

- **One row per plane.** Each run in flight on a machine has its own row: the first on the line of its machine, then one row
  above it, one below, two above, two below (26 px apart). It keeps that row as long as it is on the map; a new run takes the
  first free row. Planes never swap rows.
- **A trip, not a jump.** When a run enters a step, its plane slides along its row to the new beacon in 0.6 s, and its trail,
  which starts at the first column, grows with it.
- **The flash comes on arrival.** A run integrated while the page is open slides to `Intégré`, then flashes. Choosing another
  run meanwhile does not cut the flash. Two runs integrated at once each make their trip.
- **Nothing jumps.** A route reserves its rows (the places of its machine, else 5, 26 px apart) and never shrinks while the page is open; it grows only when
  a run arrives beyond them. Every route has the height of the largest, 5 rows at least, as in the v3 mock-up. « À bord » keeps its height
  whatever run it follows: its six boxes stay on one row, never scrolled. On a phone, each machine card
  reserves its lines the same way.
- **Columns from the start.** The map shows the columns of `cadence run` from the first view (`Lecture`, `Code`, `Tests`,
  `Porte`, `Intégré`): `Revue` and `En prod` enter when their source exists, and stay.
- **One line per label**, above its plane as in the v2 mock-up: the lot alone in flight (the column says the step), then « bloqué depuis N min » or the reason it waits;
  a run kept from the last read of a machine no longer read adds « lue à HH:MM ». It never crosses a trail; a machine that cannot be read, or whose state is
  frozen, says so in the margin under its name, in place of its description (« non lue depuis HH:MM », the detail on hover).
- **Never under a neighbour.** A label passes neither under another plane nor under what surrounds it (its halo, the disc of a
  blocked run, the rings of an integrated one): it starts after the one that covers its start and stops before the next.
  When the name of the lot is cut there, the label takes the first place where the name fits whole, further right, else on the left
  (L1297); the name ends with « … » only when there is none. Hovering a cut label shows its whole text. It never leaves the map either.
- **The time in the current step** is in « À bord ».

## Reliability and cost

The room reads the state files and the sources every 2 s:
- A remote snapshot older than the one shown (a file synced late) does not replace it. Two different snapshots read at the same
  time (same `lu`) no longer replace each other by order of arrival: the more advanced one stays (the latest sign of life, end,
  step or log line it knows), and between two equally advanced ones always the same (their JSON text compared).
- A state file caught while it is being written (cut JSON) gives the run of the previous read, not a run that vanishes and
  comes back.
- With 0 runs, the page explains how to launch one; with 30 runs, every one is on the map, labels apart.
- Measured by `test/salle-moteur-l1126.test.ts` outside any browser: one read of 30 runs and a 2,000-line source under 200 ms;
  the server, idle with a page connected, under 2 % of one core.
- A line of a log is cut and dated once; what is drawn from the lines is kept until they change (L1347). Measured on 2027-01-01 (node 22, 40 s after
  60 s of run, 3 machines, 5 runs, an 8 MiB log that gains two lines meanwhile, one client, 32 cores), the server and its children took 1.75, 1.75 and
  1.95 % of one core at a load of 10 to 13, with the calculations of L1382; 1.37, 1.20 and 1.50 % without them, measured together. On a busier computer
  each step takes longer: 2.60 % at a load of 24, against 1.70 %.
- The totals of a log move forward with the lines added to it; a test compares them, step by step, with a count from zero
  (`test/salle-rangees.test.ts`).
- Every 5 s the stream sends the event `vie`, with the time of the last view: a page tells a quiet room from a dead server.
- Measured in headless Chrome by `test/salle-mouvement-l1126.test.ts`: 300 views in a row (runs that advance, leave and arrive)
  leave the page with the same number of DOM nodes and the same kept state as after 50, and a heap that grew by less than 1 MB.

What the room shows is what `cadence run --liste` says: the same runs (minus the closed ones), the same state, the same launch
time, and the steps with the times written in each run's state. `test/salle-moteur-l1126.test.ts` compares them.

## Opening log

Each load of the page (a `GET` of `/` or `/index.html`, not its script, fonts or view stream) adds one line to a local log, its time
in ISO format (L1186, D-70): `$XDG_STATE_HOME/cadence/salle/ouvertures.log`, or `~/.local/state/cadence/salle/ouvertures.log`.
The log is outside any repository and shared by every room of the machine. Lines are only appended, so two loads or two rooms at
once each get their line. The line is written when the request arrives: a browser that leaves before the page is sent still
counts. A log that cannot be written never stops the page; the room says it once on its terminal (`ouverture non notée dans …`), and
again after a later write succeeds and fails again. `cadence salle --ouvertures` prints the total and the count per local day:

```text
ouvertures de la salle : 3 (/home/me/.local/state/cadence/salle/ouvertures.log)
  2026-12-16  2
  2026-12-17  1
```

Tested by `test/salle-jour-l1186.test.ts`.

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

## Decided lots

A stopped blocked run says « bloqué depuis N h » until the lead acts. When the lead has decided its lot in the plan, the run no longer
waits for anyone (L1232): the room reads `.cadence/raf.yaml` (or the `plan` of `cadence.yaml`) of the run's project and shows the
decision instead, grey and folded. Decisions read, in this order: lot `done` or `dropped`; `apres` not yet passed (a date after today,
or a lot still open); a review « conforme » or « non conforme » strictly after the stop (with its `time`, the next minute at the
earliest; without, the next day). A review of the same minute, or of the same day without time, decides nothing: the room cannot
tell which came first. `apres` carries no date of its own, so it counts whenever it was set; an `apres` naming a lot the plan does
not hold (or the lot itself) is a broken reference, not a decision: the run stays red. Only stopped runs are decided: a live run
without events stays red. A task run (`L42/t1`) reads its task's status (« tâche t1 close » while its lot stays open), its lot for the
rest. A lot id may hold a slash (`Q4/admin-6`): the whole id is a lot first, a task of the lot before the last slash otherwise.

A stopped blocked run whose lot is integrated is never « bloqué » either (L1329). Two sources say it, the plan first:

- the plan, when another tool keeps it and translates the state to `doing`: the states listed in
  [`plan.integratedStatuses`](raf.md) (`integratedStatuses: [teste]`) read « lot intégré (état « teste » du plan) »; a sub-task reads its own state, never its parent's;
- an `INTÉGRÉ` or `INTÉGRÉ-AUTO` line of a declared source that names this very `project:lot`, strictly after the last sign of life of
  the run: « lot intégré le 31-12 à 09:27 ». A line of the same minute or earlier, one that names the lot without its project, or one with a
  time and no sure day decides nothing.

The log only puts such a run away: it creates, removes and blocks none. The view (`/vue`) carries the reason in `tranche`, for runs and
questions alike.

The plan is read by the room that shows the page, for the projects it knows (`projets`); a run of another machine is matched by the
name of its project, and two projects of the same name decide nothing. The plan is read again as soon as the content of one of its
files changes (`cadence.yaml`, `.cadence/raf.yaml`, the plan `cadence.yaml` names, even before it exists, and the year files of the
archive next to it, `archive/<year>.yaml`: a lot closed then archived leaves the active plan as it was) — not its dates: two writes
of the same size in one kernel tick keep them. A plan being written that does not parse leaves the last reading of that same file in
place until it is whole again; a plan `cadence.yaml` names but that does not read decides nothing. Each project's plan is checked once
per composition (every 2 s), and only when one of its runs is stopped and blocked: 1.2 ms for a 1 MB plan and its 580 KB archive.

