[← cadence](../README.md)

# Stability

From 1.0.0 cadence follows [semantic versioning](https://semver.org): what is listed under
*Guaranteed* only changes incompatibly in a major version; a minor or a patch never breaks it.
One exception, decided on 2026-12-03 after asking both accounts that use cadence: in the minor 3.1.0 (L1040), `raf did`,
`raf quickwins`, the leftover `cadence orchestrate`, the `orchestrate:` key and the legacy `docs/plan/raf.yaml` were removed,
each with a message naming its replacement; the [list of removals](etudes/retraits-3.1.0.md) gives every replacement.

**Guaranteed**

- **Commands and options** of `raf` and `cadence` (`cadence raf …` is `raf …`): `init`, `add`, `start`, `done`, `drop`,
  `archive`, `status`, `todo`, `note`, `title`, `import`, `migrate`, `move`, `estimate`, `public`, `screen`, `spec`, `visible`, `ux`, `review`, `commits`, `show`, `list`, `export`, `events`, `now`, `ignore`, `check`, `gantt`, `hook`;
  `cadence news`, `session` (`start`, `close`, `next`, `context`), `lead tour`, `corrections`, `deliver`, `verify`,
  `skills`, `spec` (`cadence spec <lot> on|off` is `raf spec`; `check`, `qa`: exit **0** when the sheet is valid and the section is printed, **1** with violations, **2** on a missing or unreadable file or a wrong usage);
  their options and exit codes as the pages [raf](raf.md), [the gate](porte.md), [acceptance tests](acceptation.md), [deliver](deliver.md), [spec](spec.md), [news](news.md), [session](session.md), [lead](lead.md), [corrections](corrections.md) and [skills](skills.md) document them. A new command or option is a minor change. The command of the waves, `cadence orchestrate`, lost all its modes in 3.0.0 (L850-L856) and left the help in 3.1.0 (L1040), with `raf did` and `raf quickwins`: typed, each prints one line naming its replacement and exits 2 ([the list](etudes/retraits-3.1.0.md)).
- **The keys of `cadence.yaml`**: `plan`, `news`, `hook`, `session`, `deliver`, `porte` (its former name `orchestrate:` is no longer read since 3.1.0, L1040: the gate is refused and `cadence migrate` renames it; the keys only the waves read left with them, 3.0.0), `docs`, `qa`, `priority`, `depth`, `lead` (`lead.ux`),
  `verify` (`inPlace`, [deliver](deliver.md)), `migrate` and `resources` ([raf](raf.md))
  and the keys each of them takes (`docs`: `sync`, `since`, `articles`; `docs.articles` names both the article refreshed after a delivery and the outside documents the `doc-keeper` agent proposes lots for). A key is not renamed nor removed, nor does its meaning change; a new key is a minor change.
- **The plan file** (`.cadence/raf.yaml`; the legacy `docs/plan/raf.yaml` is refused since 3.1.0 until `cadence migrate` moves it): `project`, `prefix`, `since`, `ignore`, `lots` (with their
  fields, `tasks`, `notes`, `repos`) and `acknowledged`, and the plan formats `plan:` in `cadence.yaml` can read.
  The `version` key is kept in the file but ignored (`src/plan/plan.ts` does not read it): it is not a schema version.
- **The names of the skills** (`session-start`, `session-close`, `deliver`, `lead`) **and of the agents**
  (`ux-reviewer`, `code-reviewer`, `qa-reviewer`, `doc-keeper`, `livreur`). The skill of the waves and the `precheck-reader`,
  `spec-writer` and `acceptance-writer` agents were removed in 3.0.0 with the waves.

**Experimental** (documented, read by the code, but the contract is not frozen: a release may change or replace it, announced under *Changed* in the [CHANGELOG](../CHANGELOG.md))

- **Subcommands of `raf`**: `attente` (the pending plan of a branch held by a program, L695: which programs hold a branch is still growing), `demande` (the register of requests, L722: its fields follow how the register is used), `uses` (follows the `resources` table it checks against), `plan` (the plan file location and format it reports follow the plan reader, which is to be split from the native plan) `apres` (L1018: the events it accepts, a lot or a day, may grow) and `docs-ok` (one name per layer, no alias: the command `docs-ok`, the plan key `docs_ok`, the code field `docsOk`).
- **Tools of `cadence`**: `ref` (reference documents: its options still grow with the documents studied, and it needs outside programs), `perf` (a dashboard whose measures and thresholds are tuned), `inspect` (the inspection of the runs of a day, L627, L854: its causes, levels and columns follow what the run states write), `cost` (the cost of a rollout estimated without a model, L693: its rule and its rollout keys follow what the session journals show), `local`, `release` and `config` (the lead's own tools, shaped by how the lead works, not by a project's scripts), and `claude-hook` (the Bash hook of the plugin, called by `hooks/hooks.json`, not by hand: its output follows the refusals it recognises), and `eval` (replays the plugin eval cases a lot touches before `raf done`, L755: the command it runs follows `claude plugin eval`), and `analyse` (static analysis per technology with a ratchet, L801: its report formats grow with the projects that adopt it), and `ecriture` (short writing, L803: its heuristics for French instructions and the passive voice follow the texts they misjudge), and `suivant` (the minimal orchestrator, L931: which holds and which lots it weighs follow how the lead launches runs), and `projets` (the projects of the folder and their state, L1118: its states follow the pause of L1117), and `moteur` (the lot engine, L1081: its `moteur:` key, the format of a machine's `etat` and what counts as a hole follow the days it runs), and `vitesse` (page speed in a real Chrome by CDP, L1013: its network profile, floors and exit codes follow the measures it is used for), and `relecture` (the optional second reviewer, L1059: which lots and passes it reads twice, and its ceiling, follow the defects it really finds), and cadence init (the base of the generic mechanisms, L922: [gardes](gardes.md); the files and keys it lays down follow the mechanisms sorted from the workstation, while `raf init`, guaranteed above, stays the plan alone).
- **Keys of `cadence.yaml`**: `references` (the setting of `cadence ref` and of the routing of `cadence run`, L760), `perf` (the setting of `cadence perf`), `release` (`release.smoke`, the smoke commands of the installed package that `cadence release` runs before the tag, L696) `bounds` (the file limits given to the writer, L626) `evals` (which plugin eval cases cover which files, read by `cadence eval` and `raf done`, L755) `analyse` (the tools of `cadence analyse` and of the run's gate, L801) `ecriture` (the thresholds of `cadence ecriture` and of the writing warnings of `raf news check`, L803) `vitesse` (the CDP endpoint, pages and budgets of `cadence vitesse`, L1013) `review` (the size of a small lot whose code review is advised on Sonnet, L976: its thresholds follow the measured cost and defects of the reviews) and `language` (the language of the files cadence writes into a project, L791: its values grow with the projects that ask for one) and `gardes` (the guards of the plugin, L922: [gardes](gardes.md); the list grows as the workstation mechanisms are ported) and `securite` (the weekly audit of known flaws in dependencies, L922: its default commands follow the package managers) and `ux` (`ux.widths`, the widths of the UX and QA reviews, L1190: the list grows with the screens the reviews miss) and `conflicts` (the commands that merge a file in conflict when the lot engine carries a lot over, L1104: the contract of the command follows the files projects ask to merge) and `pause` (the projects of the folder put in pause, read by `cadence projets`, L1118: what a pause stops is L1117's): each follows its tool.

Promoting one of these to *Guaranteed* is a minor change, and calling a surface experimental commits cadence to nothing.

**Not guaranteed** (may change in any release)

- The **text of the outputs**: wording, layout, order of the lines and columns of every report, table and message
  (the `--json` outputs and the exit codes are part of the commands above; `raf export` and `raf events` carry a `schema` number, 1 today, that only a removed or renamed field changes). In a `--json` output a new field is a
  minor change, so consumers must tolerate unknown fields; removing or renaming a field is a major change.
- The mockup and conformity modes of **`ux-reviewer`** (a static mockup before the code, the running app against it after): called by the lead by hand, their brief follows the sheets.
- The **`cadence-hud` band**: its segments, colours and layout; it is versioned on its own.
- The **run states** under `.cadence-run/` and the files `cadence run` keeps there.
- The **wave journals** under `.cadence/runs` that a version before 3.0.0 left: still read by `cadence perf`, never written.
- The wording of the briefs and of the instructions inside the skills and the agents.
- The **format of the sheets** (`fiche.yaml`: the screen sheet `templates/fiche.yaml`, the back-end sheet `templates/fiche-back.yaml`, the mixed sheet) and so the invariants `cadence spec check` enforces: experimental while the next bricks of the spec step (S3–S6) still reshape it, a sheet that passes today may be refused by a later release. The `spec` commands and their exit codes are guaranteed, the keys they read are not yet.

**Node**: `engines.node` is `>=22.18` (the first Node that runs `.ts` files without a tool, which the test suite relies on). The minimum Node version follows the maintained LTS lines: when a Node line leaves maintenance, cadence raises its minimum in a **minor** release, announced under *Changed* in the [CHANGELOG](../CHANGELOG.md) with an explicit warning. Node 20, out of maintenance since April 2026, is no longer supported.

There is no schema version and no migration: a file written by an earlier release keeps working, and a key a
release adds is optional.

## Languages

The documentation (`README`, `docs/*.md`), the **names** — commands, options, keys, files and folders — and the text the tool gives to the models (the agents, the skills, the brief templates of `cadence run` under `v2/briefs/`; the few prompts held in the code, for `cadence corrections --classify` and `cadence ref`, are still in French) and to its readers (the CHANGELOG) are in English; the **messages** the tool prints (outputs, refusals) and the code comments are in French. The tool is not a French CLI: it speaks French and is named in English.

A few names are French. The key `porte` of `cadence.yaml` (L855; the French keys `maquette`, `maquetteReviews` and `fiche` it held under its former name left with the waves), and the options `--porteur` (of `spec reseal`) and `--cache-sous-causes` (of `corrections`), are on guaranteed surfaces: they keep their names until a major version, and no alias is added: two names for one key would be one more overlap. The options `--quoi`, `--largeur`, `--seuil` and `--sans-rendu` exist only under `cadence ref`, which is experimental: they follow its status, not a guarantee. So does `--force-niveau` of `cadence release` (L1041, named so by the plan), an experimental tool. The files `acceptation-<lot>.json` (and the older `acceptation.json`, still read as is), `qualite-baseline.json` and the folder `docs/nouveautes/` are French too, as are the sub-commands of the hook entry point, `cadence claude-hook retour|attente|pipe|processus|arret|heure|compactage|modele-agent`. The sheet files `fiche.yaml` and `inventaire.json` and the keys of the sheets (`sujet`, `cas`, `regles`, `contrats`, `donnees` in `templates/fiche-back.yaml`, `ecran`, `etats`, `champs`, `actions` in `templates/fiche.yaml`) are French as well: the sheet format is experimental (see above), so these names carry no guarantee.

The files cadence writes into a project (the copied runner template, the sheets, the acceptance tests) follow the French templates by default; `language: en` in `cadence.yaml` makes them English (see [config.md](config.md#language-of-the-project-files-language)).

A new name is in English: it is the language of almost every command and key, and naming new ones in French would deepen the mix.
