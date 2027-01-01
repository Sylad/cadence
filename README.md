# cadence

A small working method that lives in your repository: a versioned plan linked to your commits,
one AI session per request ([`cadence run`](docs/v2/2026-11-09-cadence-run.md)), and deliveries proved by their effect. It is for solo developers and
AI-assisted sessions who lose track of *what is left to do* and *what each commit was for*: cadence keeps both in plain files next to the code, and
[Claude Code](https://claude.com/claude-code) skills turn it into rituals. New to the words (lot, run, hold…)? [docs/concepts.md](docs/concepts.md) explains
each notion, with the figure of a run. [The case study](https://claude-code-codex-25m.pages.dev/en/case-studies/cadence/) shows cadence at work.

## Start

Needs Node 22.18 or later (see [docs/stabilite.md](docs/stabilite.md)); `cadence run` also needs Claude Code installed and logged in.

```sh
npm install -g @sylad/cadence
raf init
raf add "My first lot" --estimate 1
```

Then `raf start L1`, commit with `feat(L1): …`, `raf now` to see where you are, `raf done L1` when finished. Every command: [docs/raf.md](docs/raf.md).

## Lead several projects in 10 minutes

A parent folder, a plan in each project, a `/cadence:lead` session that picks the lots, a `cadence run` per lot that does the work.
[docs/quickstart.md](docs/quickstart.md) goes from install to the first run; [`cadence salle`](docs/salle.md) shows the runs live.
Something broken or missing? [Open an issue](https://github.com/Sylad/cadence/issues/new/choose).

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/salle-des-machines.png"><img alt="cadence salle at 1440 px on anonymised demo data: four counters of the day, three machines whose planes glide along the columns Lecture, Code, Tests, Porte, Revue, Intégré, En prod, green then amber then magenta as they move on; À bord shows the six boxes and the last lines of one run, the Fil de bord the log of events" src="docs/salle-des-machines.gif" width="1440"></picture><br><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/cycle-run-dark.svg">
  <img alt="The lead picks a lot and launches cadence run: one Opus session reads the references if any, writes code and tests in its own copy, the gate runs once, fast-forward; the lead delivers" src="docs/cycle-run-light.svg">
</picture>

## With the tools you already have

Linear, a `HANDOFF.md`, ADRs, Conventional Commits? Keep them: cadence replaces none, and each part is optional.
It can read a plan your tracker keeps (read-only) and write its plan commits in your format.
[docs/with-your-tools.md](docs/with-your-tools.md): what stays, what is optional, what plugs in.

## Install as a Claude Code plugin

```
/plugin marketplace add Sylad/cadence
/plugin install cadence@cadence        # skills, reviewer agents and the retour → geste hook (docs/lead.md); needs @sylad/cadence above
/plugin install cadence-hud@cadence    # the status band, works without the CLI
```

Details: [docs/skills.md](docs/skills.md) and [docs/cadence-hud.md](docs/cadence-hud.md).

## Where to read more

- [docs/raf.md](docs/raf.md): the plan, its commands, its file, and [a lot of the lead](docs/raf.md#a-lot-of-the-lead-local-l519).
- [The gate](docs/porte.md) (`porte:`) and [acceptance tests](docs/acceptation.md); waves were removed in 3.0.0 (`cadence migrate`).
- [Brief grid](docs/mesures/brief-implementation-enrichi-avant-apres.md) of the reviewer (L523); [AI exchanges](docs/echanges-ia.md): brief, report, review.
- [docs/deliver.md](docs/deliver.md): CI, deploy, verify, mark lots delivered (≠ finished); [remote gate](docs/remote-gate.md); [page speed](docs/vitesse.md).
- [docs/spec.md](docs/spec.md): sheets; [`cadence inspect`](docs/perf.md#inspection-of-a-days-runs-l627-l854); [`cadence cost`](docs/cost.md) before a bench.
- [docs/ref.md](docs/ref.md): reference documents and their coverage by the lots; [static analysis](docs/analyse.md); [short writing](docs/ecriture.md).
- [docs/lead.md](docs/lead.md): the lead, `livreur` agent, [memory index](docs/session.md#memory-index-size-l442), [guards, `cadence init`](docs/gardes.md).
- [docs/overview.md](docs/overview.md): the longer introduction and the map of every page; [docs/fonctionnement.md](docs/fonctionnement.md): how it works.
- [docs/stabilite.md](docs/stabilite.md): guaranteed, [English names, French messages](docs/stabilite.md#languages); [docs/qualite.md](docs/qualite.md).
- [docs/whats-new.md](docs/whats-new.md) and [CHANGELOG.md](CHANGELOG.md): what changed; [docs/config.md](docs/config.md): where cadence writes.

## License

MIT
