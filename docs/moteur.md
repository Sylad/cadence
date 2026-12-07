# The lot engine (`cadence moteur`)

`cadence moteur passe [folder] [--depth n]` (L1081, D-71) fills the free places of the machines you declare with the lots that
[`cadence suivant`](lead.md#suivant) gives, one after the other. `cadence suivant` stays the only judge of the order (the `priority:`
of the folder, lots to resume, lots at the head, drawable lots); the engine only fills the holes. Run it from the lead's parent
folder every few minutes with a timer: each pass reads everything again from disk, so a restart loses nothing.

Measure: **holes per day** (a free place, a drawable lot and an open hour, with no valid reason), target 0, and **lots launched per
day** — `cadence moteur bilan`.

## The `moteur:` key

Nothing in cadence names a machine or a project. The machines are resources declared in the `moteur:` key of the nearest
`cadence.yaml` that has it, from the folder up through its parents (like [`lancement:`](lead.md#where-to-launch-the-lancement-key)).

```yaml
moteur:
  heures: ['07:00-23:30']      # optional: open hours, local time; a range may cross midnight ('22:00-06:00'); none: always open
  signal: 10                   # optional: minutes before a hole is reported to the lead (10)
  grace: 3                     # optional: minutes a launched lot counts as running while its machine does not show it yet (3)
  machines:
    - id: big                  # the same id as in the lancement: probes, if any
      places: 2                # runs at the same time (1)
      lancer: 'cd {dir} && cadence run "Lot {lot}" --lot {lot} --fond'
      etat: registre           # the live runs of the local registry (CADENCE_HOME)
    - id: dark
      lancer: 'ssh dark "cd ~/projets/{projet} && cadence run \"Lot {lot}\" --lot {lot} --fond"'
      etat: 'ssh dark cat ~/.cadence/runs-en-cours.json'
      recuperer: 'ssh dark "cd ~/projets/{projet} && git push origin HEAD:refs/heads/lot/{lot}"'   # optional
```

- `lancer` is run with `sh -c` in the project's folder and must hand back quickly (120 s at most): the run goes on in the
  background. Exit code 0 is a launch; any other code is a **refusal**. `{projet}` (the project as `lead tour` names it), `{lot}`,
  `{dir}` (the project's folder) and `{machine}` are replaced; a value with a space or a shell character is refused, use
  `$CADENCE_MOTEUR_PROJET`, `$CADENCE_MOTEUR_LOT`, `$CADENCE_MOTEUR_DIR` or `$CADENCE_MOTEUR_MACHINE` instead (always set).
- `etat` prints the runs of the machine as JSON, `[{ "projet", "lot", "question", "fini" }]` or `{ "runs": [...] }`, run in the
  folder of the `cadence.yaml` (30 s at most). `question` (true or a text) is a run waiting for an answer; `fini: true` is a run
  that is over (it takes no place, but its lot is never drawn again). `etat: registre` reads the live `cadence run` of this
  machine. A failing or unreadable `etat` is never read as an empty machine: nothing is launched there, and it is a hole.
- `recuperer` is run once when a lot the engine launched is no longer running on its machine (after `grace`).
- A step proper to one plan (starting the lot in a plan kept by another tool, for instance) belongs to `lancer` or to the plan's
  adapter, not to the engine. The engine writes nothing to any plan.

The heat of a machine is read by the probes of the [`lancement:` key](lead.md#where-to-launch-the-lancement-key), with the same
ids: a machine set aside there (temperature, processor, memory) stays free for a valid reason. Without `lancement:` no heat is
checked; with probes that fail, nothing is launched and it is a hole (`chaleur inconnue : …`). The session cap
(`CADENCE_MAX_SESSIONS`) is not used: the places are the declared resources.

## A pass

1. Take the engine's lock (`CADENCE_HOME/moteur/passage.verrou`): a second pass at the same time prints `passage déjà en cours` and
   does nothing.
2. Read every machine. A run seen on a machine **holds its project** (one run per repository, delegated runs included) and its lot
   is never drawn: a lot launched elsewhere is never relaunched. Each `question` is printed once: `? proj:L12 sur dark : quel port ?`.
3. A lot the engine launched that its machine no longer shows (after `grace`) is **finished**: `fini proj:L12 sur dark …`, then
   `recuperer`.
4. For each machine, in the declared order: free places = `places` − its running runs − the lots just launched it does not show
   yet. A free place at a closed hour or on a hot machine stays free (valid reason). Otherwise the engine asks `cadence suivant`
   for the next lot and runs `lancer`. Never drawn: a lot it already launched (until `cadence moteur oublier`), a bench lot (title
   « Banc … » or `uses: [banc]`, launched by the lead on the bench machine), a lot whose work is in another repository (`repos:`),
   and a lot refused twice. A refused launch goes on with the next lot in the same pass (`refusé proj:L12 sur dark (1/2) : code 3 :
   … — lot suivant`); at the second refusal the lot is skipped and reported once
   (`? proj:L12 : lancement refusé 2 fois : lot sauté (cadence moteur oublier proj:L12 pour le reprendre)`).
5. A free place with no drawable lot is a valid reason. A free place left by refusals, an unreadable `etat` or unknown heat is a
   **hole**; past `signal` minutes it is reported once: `⚠ trou de 11 min sur dark (place libre, lot tirable, heure ouverte) : …`.

The state (`CADENCE_HOME/moteur/etat.json`: lots launched, refusals, open holes, questions already reported) and the journal
(`CADENCE_HOME/moteur/journal.jsonl`: `lance`, `refus`, `fini`, `recupere`, `question`, `signal`, and `trou` with its start, cause and
minutes once closed) are written at each pass.

## Bilan and oublier

`cadence moteur bilan [--jour AAAA-MM-JJ] [--json]` prints the day (local time):
`2026-12-07 · trous sans raison valable : 1 (12 min, cible 0) · lots lancés : 6 · lancements refusés : 2`, then one line per hole
with its machine, start, minutes and cause (still open ones included, counted on the day they began).

`cadence moteur oublier <projet:lot>` forgets the launches and refusals of a lot: the engine may draw it again.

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
