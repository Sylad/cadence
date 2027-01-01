# The lot engine (`cadence moteur`)

`cadence moteur passe [folder] [--depth n]` (L1081, D-71) fills the free places of the machines you declare with the lots that
[`cadence suivant`](lead.md#suivant) gives, one after the other. `cadence suivant` stays the only judge of the order (the `priority:`
of the folder, lots to resume, lots at the head, drawable lots); the engine only fills the holes. A lot whose last run waits for the lead —
integrated with no review since its end, or handed back and not closed — is never drawn ([in review](lead.md#in-review-l1231), L1231). Run it from the lead's parent
folder every few minutes with a timer: each pass reads everything again from disk, so a restart loses nothing.

Measure: **holes per day** (a free place at an open hour with no valid reason), target 0, and **lots launched per day** —
`cadence moteur bilan`. The valid reasons are four: a closed hour, a hot machine, a repository already running `parDepot` runs, and a
plan with no drawable lot **while no other cause skipped a project**.

## The `moteur:` key

Nothing in cadence names a machine or a project. The machines are resources declared in the `moteur:` key of the nearest
`cadence.yaml` that has it, from the folder up through its parents (like [`lancement:`](lead.md#where-to-launch-the-lancement-key)).

```yaml
moteur:
  heures: ['07:00-23:30']      # optional: open hours, local time; a range may cross midnight ('22:00-06:00'); none: always open
  signal: 10                   # optional: minutes before a hole is reported to the lead (10)
  grace: 3                     # optional: minutes a launched lot counts as running while its machine does not show it yet (3)
  revues: 2                    # optional: throwaway reviews at the same time with lead.salon: on (2); 0: no review (L1167/t2)
  parDepot: 2                  # optional: cadence runs at the same time in one repository, every machine counted (2, L1096)
  affinite:                    # optional: project → the machines allowed to run it (L1096); a project not listed runs anywhere
    fonds-ecran: [big]         # from another machine, `cadence suivant` says so and the order guard of `cadence run` skips its lots (L1121)
  machines:
    - id: big                  # the same id as in the lancement: probes, if any
      places: 2                # runs at the same time (1)
      delai: 120               # optional: seconds `lancer` has to hand back (600)
      lancer: 'cd {dir} && cadence run "Lot {lot}" --lot {lot} {pieces} --fond'
      corriger: 'cd {dir} && cadence run "Corriger le lot {lot} selon la revue jointe" --lot {lot} --piece {revue} --fond'   # optional (L1104)
      etat: registre           # the live runs of the local registry (CADENCE_HOME)
    - id: dark
      lancer: 'ssh dark "cd ~/projets/{projet} && cadence run \"Lot {lot}\" --lot {lot} --hors-ordre --fond"'
      etat: 'ssh dark cat ~/.cadence/runs-en-cours.json'
      recuperer: 'ssh dark "cd ~/projets/{projet} && git push origin cadence/run-{run}:refs/heads/lot/{lot}" && git fetch origin +lot/{lot}:lot/{lot}'   # optional
      version: 'ssh dark cadence --version --empreinte'   # optional: nothing is launched there unless it runs the lead's code
```

- `lancer` is run with `sh -c` in the project's folder and must hand back within the machine's `delai` (600 s by default, room
  for a delegated launch through ssh): the run goes on in the background. Exit code 0 is a launch; any other code is a **refusal**.
  Past `delai`, the whole process group of the command is killed (the `ssh`, what it started, their children), the launch counts
  as a refusal, and no other lot is drawn on that machine in the same pass. `{projet}` (the project as `lead tour` names it), `{lot}`,
  `{dir}` (the project's folder), `{machine}` and, for `recuperer`, `{run}` (the run's id; unknown: the command is refused) are replaced; a value with a space or a shell character is refused, use
  `$CADENCE_MOTEUR_PROJET`, `$CADENCE_MOTEUR_LOT`, `$CADENCE_MOTEUR_DIR` or `$CADENCE_MOTEUR_MACHINE` instead (always set;
  `$CADENCE_MOTEUR_RUN` when the run's id is known).
  `CADENCE_RUN_ORDRE=moteur` is set too: the lot was drawn in the `priority:` order, so the order guard of `cadence run` (L930,
  [cadence run](v2/2026-11-09-cadence-run.md)) does not play it again. The variable does not cross `ssh`: a remote `lancer` adds `--hors-ordre`.
  A machine whose clone is not the lead's starting branch adds `--sans-integration` (L1123): the run plays its gate but leaves `main`
  as it is, its commits stay on its branch (`fini-sans-integration`), and the lead integrates them after the review
  ([cadence run](v2/2026-11-09-cadence-run.md#run-fini-sans-intégration----sans-integration-l1123)).
- `etat` prints the runs of the machine as JSON, `[{ "id", "projet", "lot", "lots", "question", "fini", "quota", "debut" }]` or `{ "runs": [...] }`, run in
  the folder of the `cadence.yaml` (30 s at most, then its process group is killed). `id` (or `run`) is the run's id: a run is
  recognised by its id, never by its lot, so a lot relaunched on the same machine is a new run, followed, recovered and reported on
  its own. `lots` (L1346): every lot of a run that carries several (`cadence run --avec`), the one of `lot` first; each is held and never drawn
  while the run lives, and `cadence moteur oublier` of one of them forgets the run, so all of them; absent: the run has the one `lot`. `question` (true or a text) is a run waiting for an answer; `fini: true` is a run that is over (it takes no place, but its
  lot is never drawn again until `cadence moteur oublier`). `debut` (optional, an ISO instant) is the start of the run: a finished run of a
  [recurring lot](raf.md#recurring-lots-every-l1290) started before its last `raf done` no longer holds the lot (L1290); without `debut`, only the
  start of the engine's own launch carrying that id is known, and any other finished run holds it. `quota` (L1250) is the time a run waits for before it resumes after a
  quota limit, an ISO date with its time (`"2026-12-18T12:50:00.000Z"`, `quota.reprise` of the run's state); absent or `null`: the
  run does not wait; anything else makes the `etat` unreadable. Such a run is not over: it keeps its place
  ([quota wall](#quota-wall-l1250-issue-95)). `etat: registre` reads the live `cadence run` of this machine, ids
  included, and those that wait for the quota there. A failing or unreadable `etat` is never read as an empty machine: nothing is launched there, and it is a hole.
  [`cadence suivant`](lead.md#suivant) runs the same commands (L1020): a lot running on a machine is never proposed to resume.
- `recuperer` is run when a lot the engine launched is no longer running on its machine (after `grace`); it brings the run's branch
  to the lead as `lot/<lot>` (the review reads `cadence/run-<id>`, else `lot/<lot>`). A failure (ssh cut: code 255) is said
  (`⚠ récupération de proj:L12 sur dark en échec (1/3, nouvel essai au passage suivant) : …`) and played again at the next passes, three
  tries in all (L1096); the review waits for it while the branch is missing. So the command must bear being played again: a push and a
  fetch do, even when the network fell after the push. The try is written to the state before the command and its result right after (L1169): a
  pass killed meanwhile leaves one counted try, played again at the next pass; a recovery that ended is never played again. After the third failure the review says why the branch is missing
  (`branche … introuvable … (récupération en échec 3 fois : …)`).
- `version` (L1073) prints the identity of the machine's cadence: `cadence --version --empreinte` gives `3.1.1+0a1b2c3d4e5f`, the
  version and a fingerprint of the sources of the code it runs (30 s at most). The run there plays its gate with that code, the lead
  delivers with its own: on 04-12 a `porte.testReplay` on a composed gate was accepted by a remote 2.0.x and refused at the lead's gate
  (code 2) after a green run. The fingerprint covers the files git tracks in `src/`, `v2/src/`, `bin/`, the published scripts (`files`
  of `package.json`) and `package-lock.json`, as they are in the folder. It never reads a built file: `tsc` does not empty `dist/`, so
  two copies at the same commit have the same fingerprint whatever stale files their `dist/` keeps. A plan commit, a doc, a test or a
  test tool of `scripts/` does not change it; an uncommitted change to a tracked source does. A published package has no git and so
  no fingerprint: it prints its number alone and says why on stderr; to compare two machines, run each from a git copy of cadence at
  the same commit. A dev copy whose `dist/` was not rebuilt after a source changed (a `git pull` without `npm run prepare`: a tracked
  file of `src/` or `v2/src/` is newer than the last build) does not run what its fingerprint would say: the command fails (code 1)
  with `dist/ pas reconstruit dans … (src/… modifié après le dernier build) — y lancer npm run prepare`. Both identities are read
  again before each launch (never kept: a launch lasts up to `delai`, the machine may change code meanwhile; the lead's is computed
  only for a machine that has the key) and must be equal, alone on the last line of the output; otherwise the place stays free and it
  is a hole that says why: `cadence 2.0.21 sur dark, 3.1.1 ici : rien lancé : …` (update the machine), `… mais code différent
  (empreinte … là-bas, … ici …)` (same number, sources of another commit or changed without a commit: put both copies at the same
  commit; rebuilding does not change a fingerprint), `… sans empreinte du code …` (a bare `cadence --version`, a cadence that does not
  know `--empreinte`, or a published package: never taken for the same code, on the machine or on the lead), `identité du
  code du lead illisible (…)` (the lead's own identity could not be computed: its `dist/` is not rebuilt, or a file moved during a
  `git pull`; lots already launched at this passage stay recorded).
  A failing or unreadable command (ssh down: `version de cadence en échec (code 255 : …)`) is never read as a
  version: nothing is launched. Without the key nothing is checked. Limit: the machine may still change between the last reading and
  the launch itself. Independently of this key, a project whose `cadence.yaml` the lead's delivery gate would refuse, in the working
  tree or at `HEAD`, is skipped by [`cadence suivant`](lead.md#suivant), so the engine never launches it; and the gate of
  [`cadence run`](v2/2026-11-09-cadence-run.md) judges the `cadence.yaml` it integrates with the same rule.
- **Pieces of a lot** (L1187). A document the lot's text cites (title, `goal`, `cas`, notes) and its repository does not track — mockup, screen
  spec, sheet, review — leaves with the run: `{pieces}` in `lancer` (and `corriger`) becomes `--piece <path> --piece <path>`, nothing for a lot
  without any (`$CADENCE_MOTEUR_PIECES` holds the same text). When the machine's `lancer` has no `{pieces}`, the lot is **not drawn** there: a
  hole, and a line of `cadence suivant`, `cite des pièces hors de son dépôt (…) et moteur.machines dark ne les passe pas : ajouter {pieces} à sa
  commande lancer`. Not drawn either: an absolute path outside the repository with no file, or a file name unsafe in a command. A path is called
  missing only when the text names it without doubt. It is not for a web route (its first folder is not on this machine: `/404.html`), a part of
  a pattern, variable, placeholder, URL or abbreviated path (`skills/*/SKILL.md`, `${HOME}/x.md`, `<lead>/x.md`), a file a command writes
  (`> /tmp/x.md`, `tee`) or a path glued after `x:`; those still leave with the run when the file exists. A line number or range after a path
  (`spec.md:12-20`) is not part of it.
  A relative path is looked for in the repository, then in the folders above it up to the engine's `cadence.yaml`, then beside the pieces already
  found (`maquette-B.html et criteres.md`); found nowhere, it is ignored. Read as documents: `.md`, `.markdown`, `.html`, `.htm`, `.pdf`, `.png`,
  `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`, `.txt`; a folder is not, nor a name with a space. The paths are the lead's: a `lancer` through `ssh` must copy
  the files first, or name a script that does.
- A step proper to one plan (starting the lot in a plan kept by another tool, for instance) belongs to `lancer` or to the plan's
  adapter, not to the engine. The engine writes nothing to any plan.

The heat of a machine is read by the probes of the [`lancement:` key](lead.md#where-to-launch-the-lancement-key), with the same
ids: a machine set aside there (temperature, processor, memory, load, live runs cap) stays free for a valid reason
(`libre, machine chaude : …`, or `libre, plafond de runs : 3 runs vivants ≥ plafond 3` when only the cap sets it aside). Under a
runs cap (`seuils.runs`, L1049) the engine launches no more lots than the cap leaves, counted from the highest of the probe's `runs`
and the places taken it sees (`machine mini : 3/5 places prises — plafond de runs atteint (2 places laissées libres)`). A failed
launch that may have started takes its place, with or without a cap: code 255 (ssh may lose the answer after the run started, the line
says `connexion ssh coupée : le run a peut-être démarré`) or no answer in `delai`. The lot is kept in the state as launched
(`douteux`): it holds its place and its repository during `grace` and is not launched again
(`machine mini : 2/2 places prises, dont 1 par un lancement en échec qui a pu démarrer`; `plafond de runs atteint` is said only when
the cap, not the places, bounded the launches). Such a launch is neither launched nor refused yet: the journal writes it `douteux`.
Seen on its machine, running **or finished**, it is a launch like any other (`démarré proj:L12 sur mini (run …)`, journal `lance`, never
counted as a refusal by `cadence moteur bilan`; shown finished without ever being shown running — the run died with its connection, or
the machine stayed unreadable while it ran — it is then `FINI` and `recuperer` runs, as for any launch). Never seen once `grace` is
over, it did not start: no FINI, no `recuperer`, and only then is it a refused launch (journal `refus`; `pause` after a cut ssh, which is no refusal). The line says what awaits the
lot: `non démarré proj:L12 sur mini : … — de nouveau tirable`, or `— refusé 2 fois : lot sauté (cadence moteur oublier proj:L12 pour le
reprendre)`, or `— pas tiré de nouveau : dark montre un run en cours de ce lot` (`fini` likewise). The state is written as soon as such
a launch is confirmed or taken out: a pass cut afterwards does not write it twice to the journal.

**A machine ssh cannot reach is paused, not its lots** (L1168). On code 255 no refusal is counted to the lot and nothing else is
launched on that machine in the pass; then one trial launch per `grace` until a launch reaches it (accepted, refused with another code,
or its run seen there): `machine dark : ssh répond, pause levée après 9 min`. Meanwhile the free places are a hole, reported once past
`signal`: `libre, machine en pause : ssh coupé depuis 10:00 UTC (code 255 : …), un lancement d'essai toutes les 3 min`. Only the first
cut is journaled `douteux`; the trials and the end of the pause are `pause`. The other machines go on. No answer in `delai` still
counts a refusal. A `lancer` whose own command ends with 255 is read as a cut too: exit with another code from a script of yours.

A plain refusal (code 1, code 127, the run's guard saying no) hands the place back: the next lot takes it, else it is a hole. Without `lancement:` no heat is
checked; with probes that fail, nothing is launched and it is a hole (`chaleur inconnue : …`). The session cap
(`CADENCE_MAX_SESSIONS`) is not used: the places are the declared resources.

## A pass

1. Take the engine's lock (`CADENCE_HOME/moteur/passage.verrou`, `{ pid, start }`): a second pass at the same time prints
   `passage déjà en cours` and does nothing. The holder is its pid **and** its start time, like the gate's lock: after a restart,
   a pid reused by another process does not hold the lock. The lock appears already written (L1151); an empty one less than a minute old
   (an older cadence is about to write it) is held, never removed.
2. Read every machine. A run seen on a machine **counts in its repository** and its lot is never drawn: a lot launched elsewhere is
   never relaunched. Since L1096 a run no longer holds its repository alone: another lot of it is launched beside it, the repositories
   where nothing runs first, until `parDepot` runs (2) are counted there — local runs, delegated runs seen on every machine, lots just
   launched and unsure ones (a run kept from an unreadable machine), each run once (same id; without id, same lot on the same machine).
   A run with no lot in a repository stops any lot of it in progress from being resumed (it may be that lot's run). Each `question` is printed once: `? proj:L12 sur dark : quel port ?`;
   when another run of the same lot asks at a later pass (other id or other machine), its question is printed too (L1138).
   A machine that cannot be read at a pass keeps its askers as they were: the question stays in the tour and is not printed again when the
   machine is read again.
3. A lot the engine launched is tied to the id of the run its machine shows for it. It is **finished** when that run shows
   `fini`, or when the machine no longer shows it (after `grace`): `FINI proj:L12 sur dark (run 20261207-0812-ab12), lancé à …`,
   then `recuperer`. A lot never shown running (a run shorter than the interval between two passes, a `douteux` launch) is finished
   by the finished run its machine shows for the same `projet` **and** `lot`, whose id it takes; a finished run with no `lot`, or
   one the lead made the engine forget, is never its run. The FINI stays **unread** in `cadence lead tour` until `cadence moteur lu proj:L12`.
4. For each machine, in the declared order (paused ones last): free places = `places` − its running runs − the lots just launched it does not show
   yet. A free place at a closed hour or on a hot machine stays free (valid reason). Otherwise the engine asks `cadence suivant`
   for the next lot and runs `lancer`. Never drawn: a lot it already launched (until `cadence moteur oublier`), a bench lot (title
   « Banc … » or `uses: [banc]`, launched by the lead on the bench machine), a lot whose work is in another repository (`repos:`),
   a lot refused twice, and a project whose `affinite` does not list the machine. On a paused machine nothing is drawn between two trials.
   A refused launch goes on with the next lot in the same pass (`refusé proj:L12 sur dark (1/2) : code 3 :
   … — lot suivant`); at the second refusal the lot is skipped and reported once
   (`? proj:L12 : lancement refusé 2 fois : lot sauté (cadence moteur oublier proj:L12 pour le reprendre)`).
5. A free place with no drawable lot is a valid reason **only if no project was skipped for another cause than a full repository**
   (`parDepot` runs) — a lot waiting for its review or running elsewhere is a valid reason too, said after `; en attente :`. Otherwise
   it is a **hole**, with the skipped projects and their cause: a repository held (a delivery, a gate, a bench), an
   unreadable plan, a refused gate, a lot refused twice, a lot launched whose run is over and not integrated (`à intégrer`):
   `machine dark : 0/1 places prises — 1 libre, trou : aucun lot tirable, projets sautés : alpha (dépôt tenu : run L9 en cours sur
   big) ; beta (plan illisible : …)`. A free place left by refusals, an unreadable `etat` or unknown heat is a hole too; past
   `signal` minutes it is reported once: `⚠ trou de 11 min sur dark (place libre, heure ouverte, sans raison valable) : …`.

The state (`CADENCE_HOME/moteur/etat.json`: lots launched, refusals, open holes, questions already reported and, under `demandeurs`, the runs
asking each of them at the last pass, with their machine, L1138) and the journal
(`CADENCE_HOME/moteur/journal.jsonl`: `lance`, `refus`, `douteux`, `pause`, `fini` and `recupere` with the run's id, `question`, `quota` when a
[quota wall](#quota-wall-l1250-issue-95) appears, and for each hole
`ouverture`, `signal` and `trou` once closed, with its start, cause, minutes and `sautes`, the skipped projects and their cause) are
written at each pass. The state is written whole (temporary file, then rename) by the holder of the pass lock only, and each lot is
written to it **before** its `lancer` command runs (a plain refusal takes it out): `cadence suivant` and the runs cap, which read
the state without the lock, after the machines' `etat`, never miss a run already started while a launch waits for ssh.

A launch has a state of its own. Just before `lancer` runs, the lot is written **in launch** (`enLancement`: the pid and start time
of the pass), dated with the real time, not the start of the pass. While it is in launch it counts as a run in its repository
**whatever `grace` is** (`lancer` may wait up to `delai`, 600 s, far longer than `grace`), and it is never shown as finished
(`cadence suivant` says `L12 en lancement sur mini depuis 15:12 UTC`). When `lancer` returns, the lot is launched (its `grace` starts
then), taken out (plain refusal) or kept `douteux`. A pass killed while `lancer` runs leaves the lot in launch: readers treat it as
`douteux` once that pass is dead (it counts during `grace`, then no longer, and is never « à récupérer »), and the next pass says so
(`⚠ lancement de proj:L12 sur mini à 15:12 UTC interrompu (passage arrêté pendant la commande) : le run a peut-être démarré, vérifier
sur mini`) and follows it as any `douteux` launch: seen running or finished, a launch like any other; never seen, taken out with no
FINI and no `recuperer`. That turn to `douteux`, like each FINI, is written to the state at once (L1169): a pass killed right after does not
journal it, nor count the refusal, twice.

Once `grace` is over, `cadence suivant` says a launched lot `run fini, à récupérer` only when its machine was read and no longer shows it
running (L1211: a run launched 10 min ago and still running was said finished). Still shown running, the lot `tourne`; on a machine
that cannot be read, it is uncertain (`… machine illisible : fini ou non, à vérifier sur dark avant de relancer`), counted in its
repository, neither resumed nor drawn.

## Reviews of finished runs (salon, L1167/t2)

With `lead.salon: on` ([the salon](lead.md#the-salon-leadsalon)) and `revues` above 0, each pass reviews the finished runs, so that the
lead's session never does: a lot finished (step 3 above) whose run branch (`cadence/run-<run id>`, else `lot/<lot>` as a remote `recuperer` brings it back) is in the lot's repository and not yet
in its current branch gets a **throwaway review** — a detached `cadence moteur revoir`, at most `revues` at the same time, the next one
leaving when one hands back. It writes `<parent of the repository>/.cadence/revues/<repository>-<lot>.md` (a `/` of the lot written `_`;
the review it replaces kept as `<…>.prec.md`): a header `projet:`, `lot:`, `sha:` (the head of the run branch), `passe:`, `date:`, then `---`, then
the report of `claude -p --agent cadence:code-reviewer` run in a throwaway worktree at that sha (read tools and commands, no edit; killed
after 50 min; the repository's dependencies copied in as for `cadence verify --gate`: `porte.worktreeDeps`, else every `node_modules` and
the `.venv`; the brief lets the session play a reproduction in a temporary directory outside that worktree, L1130), then the second opinion of [`cadence relecture --passe <n>`](config.md) when the project's `review.second` asks for one (never
beyond the 2nd pass). The pass is 1, or the pass of the lot's previous review at another sha plus one when that review said `non conforme`;
a review `indécis` or without `VERDICT` (killed after 50 min, or by the quota) does not count: it keeps the pass and leaves the
`.prec.md` to the last decided review (L1167/t3). From the 2nd pass the scope is closed: the session gets the previous report and reviews `git diff <base> HEAD` against its points only. `<base>` is the sha of the previous review when the reviewed branch continues it; when it does not (the engine carried the code over to the current branch, or the lot is redone: the correction starts again from that branch), it is the commit where the reviewed branch left the current branch, so that lots integrated in between stay out of the closed scope.
A review in progress for a lot holds a lock (`<…>.verrou`): no pass starts another, and `cadence moteur revoir` by hand is refused (code 2); a review done by hand at
the same sha with a decided verdict is not run again, the pass hands its verdict back, even with no review place left or during a
[quota wall](#quota-wall-l1250-issue-95) (it costs no session, L1325). A verdict handed back is not trusted later: the pass reads the
file again just before it acts on it (integration, launch of the correction), since a wall can hold for days between the two. A review in
progress (lock), a file removed (the verdict is unknown) or rewritten since (no header, another lot, another sha, a last `VERDICT` line of
another class — `conforme`, `non conforme`, undecided — or none) undoes the verdict; the same class at the same sha keeps it, whatever
follows on the line (`non conforme (second avis)`). Before integration nothing is done on it and the next pass reads the file as for a lot never reviewed:
`revue de alpha:L12 refaite depuis son verdict « conforme » (le fichier dit « non conforme ») : rien n'est fait sur ce verdict, relue au passage qui suit`.
The file always
ends with a `VERDICT: conforme | non conforme | indécis` line, the one `cadence run` reads for its escalation; while the second opinion runs, the first
report stays out of the file (no `VERDICT` line yet, read as a review in progress); a second opinion `non conforme` after a `conforme`
review adds its own. The pass that sees the session over prints, journals (`revue`) and sends the salon
one line: `REVUE alpha:L12 : non conforme → /…/.cadence/revues/alpha-L12.md`. A finished lot without a run branch, or already
integrated, is not reviewed (`pas de revue pour alpha:L12 : …`, not sent to the salon). Its output goes to `<…>.log` next to the file.

## Integration of a compliant review (salon, L1167/t4)

In the same pass, a review handed back `conforme` is **integrated** once, in the lot's main repository, on its current branch: the commits of
the run branch up to the reviewed sha that the branch lacks are cherry-picked; the test files the lot touched (`*.test.*`, `*.spec.*`,
`test_*.py`, `*_test.py|go`) are played by `cadence verify --gate --sha <head> --tests …` (`porte.testReplay`; none touched: none played);
then `raf review <lot> "conforme : revue auto <sha> (.cadence/revues/<file>), reporté sur <branch> <head>"` (a sub-task's review goes on its
parent lot), `raf done <lot>`, and the plan commit command that `raf done` prints (for a sub-task, which `raf done` prints none for, the same
command computed by the engine). The salon gets one line, journaled `integre`:
`INTÉGRÉ alpha:L12 : 2 commit(s) reporté(s) sur main 1a2b3c4d5, 1 test(s) ciblé(s) verts, plan à done commité 6e7f8a9b0` (`passage clos au plan` for
a recurring lot, back to `todo`, L1290). Refused before
anything is touched: a detached HEAD, the plan file not committed, the lot already `done` or `dropped` in the plan (or its pass already ended), a modified tracked file. At a later
obstacle — a conflict, a red or unplayable targeted test, `raf` refused, the plan commit refused — only the integration's own work is undone:
the files `raf` modified are restored, then the branch is put back to its commit from before (`git reset --keep`) when HEAD is still the
integration's last commit, else (a commit arrived meanwhile, such as a `plan:` commit of the lead) the lot's commits are reverted; an
uncommitted change of someone else is never discarded. The salon gets, journaled `suite`:
`SUITE alpha:L12 au lead : tests ciblés rouges (…) ; main remise à 1a2b3c4d5` (`hors délai` instead of `rouges` when the tests were killed
after 20 min). The exact content of the plan file is kept before `raf` writes it and put back as is on any failure; a plan modified while the
targeted tests ran (an uncommitted note of the lead) is neither touched by `raf` nor committed: SUITE to the lead. The integration is marked in
progress in the engine state before the cherry-pick; a pass that finds the mark (the previous pass died) tries nothing and says
`SUITE alpha:L12 au lead : intégration interrompue, main contient peut-être les commits de L12`. Events are dated when written. A `suite` line of the
journal carries the folder of the project (`dossier`) and, when nothing was left on the branch, `refus: "integration"`: what
[`cadence inquisition`](inquisition.md) reads. Either way the
lot is not integrated again by the engine.
After integrations, the pass reads the clock, the plan and the machines again before launching anything (targeted tests can take minutes).
A repository whose main tree is read by a gate played in place (`verify.inPlace: true`, L1109) is left alone while it runs: the cherry-pick
and the plan commit are program commits that the guard lets through, and they would make that gate `non probant`. The lot waits, nothing is
touched, and the salon gets one line per gate: `ATTENTE alpha:L12 : une porte joue en place dans /…/alpha (cadence verify --gate 1a2b3c4 (pid …,
depuis …)) — intégré au passage qui suit sa fin`; the first pass after the gate ends integrates it.
The other order is covered too (review of L1109): the engine marks its integration in the repository (`<git-common-dir>/cadence/integration/`)
before it looks for such a gate, and keeps the mark for the whole report (cherry-pick, targeted tests, plan commit). An in-place gate started
by another process meanwhile sees the mark after taking its own hold, plays nothing and exits 2 (`verify --gate 1a2b3c4 : le moteur intègre
alpha:L12 (pid …, depuis …) dans l'arbre principal /…/alpha — HEAD peut y bouger, rien n'est joué ; la rejouer quand il a fini …`), instead of
ending `non probant`. The engine's own targeted tests, played in place as its descendants, are not held back; a mark left by a dead pass counts
for nothing.
A repository frozen by `cadence release` (L1112, [releasing](releasing.md#the-leads-steps)) waits the same way, until the push of the tag:
`ATTENTE alpha:L12 : cadence release 3.1.2 (depuis 14:02 UTC) gèle /…/alpha — intégré au passage qui suit le push du tag v3.1.2 (gel : …, à
retirer si la release est abandonnée)`; a freeze posed by hand waits until it is removed (`ATTENTE alpha:L12 : un gel posé à la main (…) gèle …`).
Each pass removes the ended freeze of every project (tag on the remote, 6 h without a write), since the parent folder's integrator only reads
whether the file exists. The engine marks its integration before reading the freeze, the release freezes before reading the mark: whatever the
order, one of them steps back.

## Defects outside the sheet: sub-lots (L1133)

A review puts aside the major defects on a case that the lot's ready sheet does not write ([echanges-ia](echanges-ia.md#a-defect-outside-the-lots-sheet-hors_fiche-l1133)).
When the engine notes that review, compliant or not, it first adds one lot per such case: `raf add --under <lot> --note=<proof>` (the parent lot
for a sub-task), titled `Hors fiche de L12 (src/x.ts) : <scenario>`; the note holds the review, the full place, the proof and its output. A lot
under another does not hold `raf done`, unlike a sub-task. All of it goes in the same plan commit as the review, and the line ends with
`, hors fiche en sous-lot : L40, L41`. Two defects are the same case when they have the same title: same file (line numbers left out) and same scenario.
They are also the same case when another review (the second opinion, a later pass) words it differently, on the same file, with the same proof
command and the same output. Two ids of one review with different scenarios stay two cases. An open or dropped lot under the parent that carries
the case is not added twice: what it does not say yet (a proof, the other wording) is added to its notes. Once that lot is `done`, the case coming
back opens a new one. The defects are read once, with the verdict: a review file rewritten during the targeted tests changes nothing.

- The plan is held by a `cadence run`: the writes wait in the pending plan, proof included, and the line says
  `, 1 sous-lot(s) hors fiche dans le plan en attente (raf attente)`.
  A sub-lot whose `raf add` is still waiting is not added a second time: what another review says of it (a proof, the other wording) is joined to the note of that
  pending `raf add`. When the engine does not write (bench due, red tests), the line gives that note in full, to record after `raf attente appliquer`.
- `raf` refuses, the plan was modified meanwhile, the bench is due, the targeted tests are red, the integration was interrupted: whatever the outcome,
  the line ends with ` ; hors fiche à mettre en sous-lot : raf add …`, the commands to paste in the repository, with the cause of a refusal. A refusal does
  not hold back the review nor `raf done`.
- `plan.requirePlanned` with a parent lot that has no window: the engine does not choose one. The command carries `--planned <today>..<today>`, to adjust.

The second opinion's defects are filed the same way, under ids prefixed `avis2-`.

## A non-compliant review: the correction goes first (salon, L1104)

In the same pass, a review handed back `non conforme` **less than 12 hours ago** is handled once, in the lot's main repository: the
same refusals before anything is touched as for a compliant review (SUITE to the lead), then the run's commits are cherry-picked and its targeted
tests played, so that the work is not lost and the correction starts from it. A conflict the project cannot settle
([below](#conflicts-settled-at-the-carry-over-conflicts-key)), or red or unplayable targeted tests: the commits are
undone (as above) and the lot is **to be redone** from the current branch. Either way `raf review <lot> "non conforme : revue auto <sha>
(.cadence/revues/<file>), reporté sur <branch> <head>"` (or `non reporté sur <branch> : à refaire`) is written and its plan commit made — the
review history that sends a lot to Fable after two non-compliant reviews ([cadence run](v2/2026-11-09-cadence-run.md)) reads it; a refused
`raf review`, or a plan modified meanwhile, leaves the plan as it was and the line says so. No `raf done`.
Then the **correction goes to the head of the engine**: before any lot that `cadence suivant` draws, a machine that declares `corriger` launches
it as soon as the lot's repository is free and no run of the lot is seen elsewhere. `corriger` is run like `lancer`, with `{revue}` (the review
file, also `$CADENCE_MOTEUR_REVUE`) and `{correction}` (also `$CADENCE_MOTEUR_CORRECTION`) = `reporte` (the code is on the branch, fix it) or `refaire` (redo the lot);
a machine without `corriger` launches no correction, and `{revue}` or `{correction}` in `lancer` is refused. The line, journaled `correction`:
`CORRECTION alpha:L12 : en tête du moteur (non conforme n° 1 du jour) ; 1 commit(s) reporté(s) sur main 1a2b3c4d5, …`. The correction is a new
launch of the lot, reviewed in its turn (2nd pass, closed scope; the major defects of a JSON review reach the correction as written and its
review checks each id: [docs/echanges-ia.md](echanges-ia.md)); it is launched once: it counts as launched as soon as a launch of the same lot
exists after it went to the head (a doubtful launch never seen is withdrawn and the correction waits again).
The engine stops at the **3rd non-compliant review of the day** for the lot (`revue` events of the journal on the review's local day), or when no machine declares
`corriger`: the code is still carried over, and `SUITE alpha:L12 au lead : 3e non conforme du jour : plus de correction automatique ; …`.
A correction refused twice is SUITE to the lead too; a lot made `done` or `dropped` in the plan before its correction leaves is withdrawn
(`correction de alpha:L12 retirée : …`). The review file is read again before the correction is launched (same reading as before an
integration, L1325): while a review of the lot is in progress the correction waits (`en attente : alpha:L12 correction en attente (revue en
cours, pid 4242)`); a review still `non conforme` at the same sha lets it go, with that file; any other change withdraws it and goes to the
lead, the non-compliant code being already on the branch:
`SUITE alpha:L12 au lead : revue refaite depuis son verdict « non conforme » (le fichier dit « conforme ») : correction retirée, code déjà reporté sur la branche courante`
(or `code non reporté`). A non-compliant review handed back more than 12 hours ago (an engine state from before L1104, an engine stopped that long) is left to the lead.

## Conflicts settled at the carry-over (`conflicts` key)

A file that two lots of the same day both change (the line budget `v2/budget.json`) stops the cherry-pick of the second one. A project declares
in its `cadence.yaml` the files it knows how to merge: `conflicts: [{ paths: [v2/budget.json], command: node scripts/fusion-budget.mjs }]`.
When **every** file in conflict has an entry, the engine runs each command in the repository with the file as argument (60 s at most); the
command reads the three versions in the index (`git show :1:<file>` the ancestor, `:2:` the current branch, `:3:` the carried commit) and writes
the merged file; the engine stages it and goes on with the cherry-pick (a commit left empty is skipped, and the count of carried commits says so).
The line then ends with `; conflit de v2/budget.json réglé (clé conflicts)`. Nothing is settled, and the whole carry-over is abandoned as for any
conflict (the branch back where it was), when a file in conflict has no entry (`conflit sans résolveur déclaré : …`), when a command fails
(`résolveur de … en échec : <its last line>`), leaves the conflict markers or changes another tracked file, or when the key is malformed
(`clé conflicts illisible : …`). The entries are read on the current branch before the carry-over: a key brought by the lot itself is not played.
`scripts/fusion-budget.mjs` merges the budget module by module (totals recomputed, both lots' `hausses` kept) and refuses a module raised on both
sides to two values: the merged budget needs its own raise, written by a lot (up to +150 with its reason, L1268) or granted by a lead note
« budget <module> <n> » (L951).

## Required eval cases (L1104)

Before `raf done`, the integration of a compliant review plays the plugin eval cases that the lot's files touch — those of **all the lot's commits
on the branch**, as `raf done` reads them (a first pass already carried over included), not only the commits just carried (the `evals` key of the
repository's `cadence.yaml`) and that have no green verdict for the head: `cadence eval <lot>` (billed, about 1 min per case; nothing is played
when every case is green or none is touched; a red case graded by a model is compared with the lot's starting point, L1309). Not judged (exit 3,
L1287) reads `cas d'éval non jugée (…)`. During a [quota wall](#quota-wall-l1250-issue-95) they are not played (L1325): the commits are undone, the
lot waits for the end of the wall (`ATTENTE alpha:L12 : cas d'éval du lot à jouer, quota : aucun lancement jusqu'à 08:00 UTC le 2026-12-21 — intégré
au passage qui suit`, said once per wall) and the first pass after it integrates it, unless the review was done again meanwhile
([read again](#reviews-of-finished-runs-salon-l1167t2) at each pass); when another commit landed during the targeted tests, the
commits are undone by revert and the lead gets a `SUITE` instead (`cas d'éval non joués (quota : …)`). Red, killed after 20 min, or still without a green verdict for the head afterwards: the commits are
undone and `SUITE alpha:L12 au lead : cas d'éval rouges ou non joués (…)`.

## Lot that cites the bench, banc dû (L1136)

A lot whose title, goal, cases or notes say it is « vérifié sur le banc » (quoted phrases excepted) is not closed by the engine without a bench proof
at its integrated head: the latest note `banc <sha> : …` of the lot must name its last work commit (the gate of `raf done`, [raf](raf.md)). The
carry-over makes new commits, so after the targeted tests and eval cases the commits stay on the branch, the plan is not touched (neither `raf review`
nor `raf done`), and the lead gets `SUITE alpha:L12 au lead : banc dû — 1 commit(s) reporté(s) sur main 1a2b3c4d5, …, plan non touché ; L12 cite le banc
… puis raf note L12 "banc <sha> : <ce que le banc a montré>" ; puis raf review L12 "conforme : revue auto …" et raf done L12`. Nothing is retried. With a defect [outside the sheet](#defects-outside-the-sheet-sub-lots-l1133), the line goes on after that with
` ; hors fiche à mettre en sous-lot : raf add --under L12 '--note=…' -- '…'`.
A sub-task is integrated as before: `raf done` of its parent lot holds the gate. Vécu 10-12 (pro account): 4 review corrections out of 8 for a bench
not played or a missing `-banc` test.

## Quota wall (L1250, issue #95)

Lived on 18-12: 2 places, both runs hit the 5-hour limit at 12:02 (reset at 12:50). A waiting run was no longer in the registry, so
each pass counted it finished and launched a new lot into the same wall; at 12:50 every run resumed in the same minute, 8 sessions
for 2 places.

- **A run that waits keeps its place.** `cadence run` stays in the registry while its process waits for the reset
  ([cadence run](v2/2026-11-09-cadence-run.md)); `etat: registre` shows it with its `quota` time, a command `etat` must print the
  field. It counts in the places of its machine (the pass, `cadence suivant`, the runs cap of `lancement:` and `--liste`) and its
  lot is not finished. A run killed while it waits is no longer shown: its lot is finished after `grace`, as before.
- **No launch during the wall.** While a run seen on any machine waits for a time still to come, the pass launches nothing,
  on any machine (the limit is the account's), and starts no review (a verdict already written is still handed back and integrated,
  L1325, unless [eval cases](#required-eval-cases-l1104) are to be played: that lot waits): each machine with a free place prints
  `machine dark : 0/1 places prises — libre, quota : aucun lancement jusqu'à 12:50 UTC` (the latest time among the waiting runs,
  with ` le 2026-12-21` when it is another UTC day). It is a valid reason, never a hole. The journal gets one `quota` event when
  the wall appears or its time changes (`machine`, `run`, `cause`), not one per pass. With an `etat: registre` machine, the
  registry is read again before every launch of the pass: a run that hits the limit while a `lancer` command plays stops the next
  launch, on that machine and on the following ones. The lead's hour reminder does not say `aucun run vivant` while runs wait.
  A machine whose `etat` fails is not an empty machine: while one is unreadable (`machine dark : état en échec (code 255) : …`,
  ssh down), the wall already written in the state (`quota`) stays until its time, on every machine; once the time has passed,
  or once every machine is read again and no run waits, it is lifted. No wall is made up when none was written.
  The re-read before each launch and the thresholds at the resume hold for `etat: registre` machines only.
- **Resumes take their turn.** Once the time has passed, each waiting run plays `cadence moteur reprise <run> --json` from its
  repository before it resumes, and again every minute while the answer is no; its state stays `quota` until then. Under the pass
  lock, the command counts the places of the `etat: registre` machine of the nearest `moteur:` key: runs that run, lots just
  launched and not shown yet, turns already given to runs that have not resumed yet (kept `grace` minutes). Places all taken
  (`2/2 places prises sur ici`), a `lancement:` threshold reached (`machine chaude : …`, `plafond de runs : …`), unknown heat
  (`chaleur inconnue : …`) or a pass in progress: exit code 1 and the reason, the run waits. Otherwise exit code 0, and the turn is
  written in the state (`reprises`). Without `--json`: `reprise de <run> : tour venu (…)` or `en attente (…)`. With no `moteur:`
  key above the repository, or no `etat: registre` machine in it, the places are not known there: the turn is given, and the
  reason says so. A run id that is not a living run waiting for the quota in the registry (unknown, dead, running) gets neither:
  `moteur reprise : aucun run « <run> » n'attend le quota au registre de cette machine`, exit code 2. A run whose question could
  not be judged (cadence failing, unreadable answer) resumes and says it in its journal.
  It is the one `cadence moteur` command a run may play.

## Bilan and oublier

`cadence moteur bilan [--jour AAAA-MM-JJ] [--json]` prints the day (local time):
`2026-12-07 · trous sans raison valable : 1 (12 min, cible 0) · lots lancés : 6 · lancements refusés : 2`, then one line per hole
with its machine, start, minutes and cause (still open ones included, counted on the day they began).

`cadence moteur oublier <projet:lot>` forgets the launches and refusals of a lot: the engine may draw it again. The finished runs
the machines show for it, recognised by their id at the next pass, no longer hold it back (a finished run without an id still does).
The key may leave out the folders above the project (L1303, issue #105): `project:L12` stands for `parent/project:L12` when it is the only
known key ending so, and the answer names the whole key (`parent/project:L12 oublié : …`). No such key, or several: exit code 2,
nothing is written, and the possible keys are listed as commands to type. The known keys are the lots launched, refused or set aside by
the engine and the finished runs its machines show; there is no « rien à oublier » with exit 0 any more.
`cadence suivant` names each ready lot the engine will not draw, with the reason ([docs/lead.md](lead.md#suivant)); `raf todo` on a lot the
engine launched prints the `oublier` command to type. In a key, the project is its path from the folder the engine runs on (`moteur passe
[folder]`, kept in the state): both commands name it from there, whatever folder they are typed in, so `app` and `parent/app` are never taken
for one another. A pass run on another folder renames the refusals and the lots set aside from it (`app:L12` reads `../app:L12` from `parent/`,
and takes its name back at the next pass on the folder above); a launch keeps the name its machine shows, and `cadence suivant` says nothing
of it to a project of the same name in another repository. While a run of the lot is going, started by the engine or by hand, on this machine
or another, `cadence suivant` advises nothing to forget.

A launch whose run id is not known takes a finished run of its lot for its own only if it is not another launch's: by id, or, for runs without
an id, one finished run per launch of the lot already finished without an id on the same machine (a correction launched while the machine still
shows the first pass waits for a second finished run, or for the grace period).

`cadence moteur lu <projet:lot|tout>` marks the FINI of a lot (or all of them) as read; same short keys, looked for in the same places as
`oublier`, same refusal of an unknown or ambiguous one.

`cadence lead tour` prints, after the line of `cadence suivant`, the engine's open holes (or, with none, the last closed one) and
each unread FINI: `moteur : trou ouvert sur dark depuis 10:34 UTC (6 min) : …`, `moteur : FINI non lu proj:L12 sur dark (run …) à
10:34 UTC — cadence moteur lu proj:L12`. Nothing when the engine never ran under `CADENCE_HOME`.

## Running it periodically

A systemd user timer (or cron) runs a pass every few minutes and survives a restart:

```ini
# ~/.config/systemd/user/cadence-moteur.service
[Service]
Type=oneshot
WorkingDirectory=%h/projets
ExecStart=/usr/bin/env cadence moteur passe

# ~/.config/systemd/user/cadence-moteur.timer
[Timer]
OnBootSec=2min
OnUnitActiveSec=3min
[Install]
WantedBy=timers.target
```

`cadence moteur` is refused inside a run session: it is the lead's work.
