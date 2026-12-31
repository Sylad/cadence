[← cadence](../README.md)

# Guards and `cadence init` (L922)

A new machine should bring back the working mechanisms without any manual step (D-43). The inventory of the workstation
mechanisms, each sorted generic or personal, is [etudes/mecanismes-L922.md](etudes/mecanismes-L922.md). The generic ones now
ship with cadence: hooks of the plugin (`hooks/hooks.json`), lines of `cadence lead tour`, a check in `cadence run`, and
`cadence init`, which lays down their settings in a new project or lead folder.

## `cadence init`

```sh
cadence init [--project name] [--prefix L] [--no-hook] [--regles carte|ecran]…
cadence init --verifier
```

In a git repository without a plan, it runs `raf init` first (the three options go to it); `raf init` itself still creates the
plan alone. Then, writing nothing that is already there:

| What | Where | Covers |
|---|---|---|
| `gardes:` with every guard `on`, commented | `cadence.yaml` | the hooks below |
| `lead.arret: "19:30/20:00"` and `lead.reprise: "06:00"`, **as comments only**: nothing stops until you uncomment them and set your own hours — not written when a parent folder already holds `lead:` or `priority:` | `cadence.yaml` | R5, H2, H3a |
| `session.memoire.tasser: on` and the commented `memory.indexMaxBytes` | `cadence.yaml` | S13 |
| a commented `securite:` block (no audit until uncommented) | `cadence.yaml` | L16 |
| a bound for `CLAUDE.md` in `bounds:`: 120 lines, or the measured length of a longer existing `CLAUDE.md` (a bound already exceeded would fail the gate), with the target in a comment | `cadence.yaml` | P11 |
| the generic rules: need first then mechanism, register of requests (`raf demande new`), temporary files in `tmp/`, a thin `CLAUDE.md`, stop at a fixed time, stop a process by its group | `CLAUDE.md`, between `<!-- cadence:regles -->` markers | R3, R4, P1, P11 |
| `tmp/` | `.gitignore` | P1 |
| a minimal README to fill in: role, bricks, a Mermaid diagram, how to run (L1124) — not written when the root already holds a README, whatever its case or extension | `README.md` | L1124 |
| a default `docs.sync` ([news](news.md#documentation-that-follows-the-code)): the usual code folders that exist (`src`, `app`, `lib`, `backend`…; `src/**` when none does, and the report says that `paths` is to be set), tests left out, must come with the README or a page of `docs/`; adjust `paths` to the project (L1124) | `cadence.yaml` | L1124 |

A key already in `cadence.yaml` is kept as is (`cadence.yaml : gardes déjà là, gardé`); a block already in `CLAUDE.md` is not
copied twice. Run again, `cadence init` writes nothing. A `docs:` key already there without `sync` (`docs.articles` alone) receives
`sync`, the rest of the file unchanged; when it cannot be completed safely (`docs: { … }` on one line, `sync:` with no value), nothing
is written in it and the lines to add are printed. Outside git, the folder is taken as a lead folder: no plan, no `.gitignore`, no
README, no `docs.sync`.

It ends with the check of `--verifier` and proposes the environment of the lead session, `CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000`
(H10) and `CADENCE_MAX_SESSIONS=5` (H11): cadence never edits the settings of Claude Code, you add them yourself.

`--regles carte` adds the thirteen invariants of a map (legend follows the rendering, units, sources, validity, kind of data,
time, colour scale, readable without colour, shared link, export, visible failure, sheet on click, phone and large screen) to
`CLAUDE.md` (R1). `--regles ecran` lays the skill `regles-ecran` in `.claude/skills/regles-ecran/SKILL.md` (rules to load before
coding a screen, checks before saying it is done) and a `CLAUDE.md` block that loads it (R2). Another value is refused before
anything is written.

### `cadence init --verifier`

Checks, outside the plugin (an emptied settings file may have lost the plugin itself, S6): the settings file of Claude Code
(`CLAUDE_CONFIG_DIR` or `~/.claude`, `settings.json`) still parses, the plugin `cadence@…` is enabled in it or in a `.claude/`
of the project, and `cadence` is on the `PATH` (every hook starts with `command -v cadence`). One line per check (`✓`, `⚠`, and
`·` for the guards and the proposed environment); exit code 1 as soon as one `⚠`. `cadence lead tour` repeats each `⚠` as
`⚠ gardes : … (cadence init --verifier)` for a folder whose `cadence.yaml` holds `gardes:`.

## The guards of the plugin (`gardes:`)

**Opt-in.** cadence also serves accounts that never asked for these guards: nothing is on until asked. Each hook reads its
setting in the nearest `cadence.yaml` that holds a `gardes:` key, walking up from the folder of the session (a project without
the key follows its lead folder). A guard acts only under `gardes.<name>: on` (or a table for `modeleAgents`); without the key or
under `off`, it does nothing (`cadence init --verifier` lists the guards on).

### A guard that breaks down

A guard that cannot answer refuses the call, instead of letting it through in silence (L1286):

| Breakdown | What happens |
|---|---|
| `processus`, `pipe`, `arret` or `modele-agent` crashes, or cannot read its input (empty or truncated JSON) | the call is refused (exit code 2), with the cause |
| one of them takes more than 30 s | the call is refused by Claude Code (`"onFailure": "block"` in `hooks/hooks.json`, Claude Code 2.1.295 or later) |
| `gardes:` holds a refused value | every guard stays on, except those read as `off`; `cadence init --verifier` and `cadence lead tour` print `⚠ … réglage gardes: illisible` with the fault |
| the whole `cadence.yaml` cannot be read | the guards stay on, but `arret` refuses nothing: its hours (`lead.arret`) are in the unreadable file; `cadence init --verifier` prints the same `⚠`, `cadence lead tour` its error line at the top |
| `cadence` is not on the `PATH` | nothing is refused, so an account without the command is not blocked; the start of the session says it once |

The reminders (`attente`, `retour`, `bornes`, `heure`, `compactage`) never block. The guards of a `cadence run` session
(`premier-plan`, `captures-hors-depot`, `commandes-hote`, `cadence-permise`, `lecture-obligatoire`) follow the same rule; there a
missing script or a missing `node` also refuses. If a broken `cadence` refuses every Bash call, repair it from a terminal, or turn
the plugin off meanwhile: `claude plugin disable cadence@cadence`.

```yaml
gardes:
  processus: on
  arret: on
  heure: on
  compactage: on
  modeleAgents: on      # or a table: { Explore: haiku, web-fetch: haiku, Plan: sonnet }
  connexion: on
```

| Guard | Hook | What it does |
|---|---|---|
| `processus` (H1) | `cadence claude-hook processus`, PreToolUse Bash | refuses `pkill`, `killall`, `pgrep -f` (`pgrep` alone passes), `fuser -k`, a `kill` whose pid comes from `ss`, `lsof`, `fuser` or `netstat` (substitution `kill $(lsof -t …)`, pipe `lsof -t … \| xargs kill`, or a variable filled by the reading; reading a port then killing a pid written out is allowed), and a `kill` of an ancestor of the command, of a Claude Code process or of the session's own group; `kill -- -<group>` of a group you launched passes. It runs after the reminder of `cadence claude-hook attente`, which refuses nothing |
| `arret` (H2, R5) | `cadence claude-hook arret`, PreToolUse Bash and Agent | between the last deadline of `lead.arret` and `lead.reprise` (`06:00` by default), refuses `cadence run` (but `--liste`, `--clore`, `--archives`), `cadence moteur passe`, `cadence deliver` (not `--dry-run`), `cadence local start`, `claude -p` and any sub-agent; reading and closing stay allowed. A launch agreed with the human carries `CADENCE_ACCORD_ARRET` in its command or in the sub-agent's prompt. No `lead.arret`: off. The session of a run (`CADENCE_ORCHESTRATED`) finishes its work |
| `heure` (H3a, H3b) | `cadence claude-hook heure`, UserPromptSubmit, and PostToolUse after 16:00 at most every 15 min | `heure (cadence) : il est 17:23 · 19:30 dans 2 h 07 min · 20:00 dans 2 h 37 min`, with `⚠ trop tard pour un run de ~N min`; when the lead folder declares `moteur:`, the engine lines this session has not seen yet and `⚠ moteur : aucun run vivant` outside the stop window (a run that waits for the quota reset counts as living, L1250). Its state per session lives in `<CADENCE_HOME>/heure/` |
| `compactage` (H6) | `cadence claude-hook compactage`, PreCompact | prints the list the summary keeps word for word (background work, open questions, lots waiting for a step, requests touched), then the unfinished runs of the projects of the lead folder and the open requests (`.cadence/demandes`) |
| `modeleAgents` (L8, L9) | `cadence claude-hook modele-agent`, PreToolUse Agent | an agent that reads (`Explore`, `web-fetch`: `haiku`; `Plan`: `sonnet`) launched without `model` gets the model of the table (`updatedInput` only, never a `permissionDecision`: an `ask` or `deny` rule of the user still applies); a call that gives its model, or a type outside the table (`general-purpose` can write code), is left alone. The `qa-reviewer` agent declares `model: sonnet`. Its effect on cost and conformity is not measured yet: [v2/agents-lecture.md](v2/agents-lecture.md) |
| `connexion` (S4) | none: read by `cadence run` | see below |

## In `cadence run`: the connection first (S4)

Under `gardes.connexion: on` only, before the worktree, `cadence run` plays `claude auth status` (`CADENCE_CONNEXION` replaces the command; a success is kept 6 h
in `.cadence-run/connexion.json`). When the CLI says it is logged out, the run is handed back in the state `connexion`: no
worktree, no branch, no session, 0 $, with the step (`claude`, then `/login`, then the same `cadence run`). A missing CLI or an
output it cannot read never blocks a run: `cadence run : connexion non vérifiée (…)`. `--reponse` on such a run is refused,
`--liste` says it, `cadence lead tour` prints `⚠ connexion : run <projet> <id> rendu sans session …`.

## In `cadence lead tour`

- **Quota pace** (L7), `lead.rythme: on` by default: at the pace taken since the weekly reset, counted in working hours only (from
  `lead.reprise` to the last deadline of `lead.arret`, else 08:00–20:00), the date the quota would be empty; when it falls before
  the reset, `⚠ rythme du quota : … le quota serait vide vers jeu. 10-12 19:00, avant la remise à zéro (sam. 12-12 09:00) ·
  plafond conseillé : 1 créneau sur 5 (cadence lead plafond 1)`. The tour sets no ceiling. Silent when the quota holds, before
  two working hours since the reset, or without a reading of the band.
- **Known flaws of dependencies** (L16), weekly (`securite.jours`), only under a `securite:` key (`on` or an object) of the project, else
  of the lead folder (an audit goes over the network: none without the key): the audit of every project, all dependencies then production
  only, kept in `<CADENCE_HOME>/securite.json`; `⚠ failles : <projet> · 1 critique, 4 haute (production : 1 critique, 0 haute) ·
  critique en production depuis le 01-12 (8 j, au-delà de 7 j) · relevé du 09-12 (npm audit --json)`. The command comes from
  `securite:` (`commande`, `production`, `jours`), else `npm audit --json` with a `package-lock.json`, `pnpm audit --json` with a
  `pnpm-lock.yaml`; the project's key wins over the lead folder's, `securite: off` turns it off, no lock file means no audit.
- **Guards unplugged** and **runs handed back for the connection**: see above.

## In `cadence session`: packing the memory index (S13)

`cadence session close --tasser`, or `session.memoire.tasser: on` at every start and close, keeps `MEMORY.md` under its
threshold ([session](session.md#memory-index-size-l442)) without a model: dated index lines move, oldest first, to
`index-secondaire.md` next to it, never a line with ⚠, never a rule of behaviour (règle, toujours, jamais, ne pas, doit…), never
an undated line; nothing is deleted, `MEMORY.md` keeps one line to the secondary index. Without the option or the setting,
`session close` only proposes, as before.
