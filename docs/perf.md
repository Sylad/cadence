[← cadence](../README.md)

# perf

`cadence perf [folder] [--since date] [--json]` is the permanent dashboard of the workflow. It calls no model, writes nothing
(no journal, no plan, no cache) and reads, from the folder (default: the current one), the wave journals
`<folder>/.cadence/runs/<wave>/<project>--<lot>.json` (with each wave's `wave.json`), the state files of `cadence run` (`.cadence-run/<repo>-<id>.json`
next to each repository, [below](#lots-made-by-cadence-run-l795)) and the plan of every project of the folder
(one nesting level, like `cadence corrections`: `group/gamma`; a `tmp/` folder is never read: its working copies would count their lots twice, L241).
Run inside a repository — the folder is a project, or has no project below it and a project above it (a subfolder of the repository) —, `perf` reads that
project alone, whatever its plan (`.cadence/raf.yaml`, the legacy plan not yet moved by `raf migrate`, or the `plan:` of its `cadence.yaml`), with the `cadence run` states next
to it; the price grid and the causes cache are read in the repository first, then in the folder above it; in a git worktree of the repository (a `cadence run` copy), it reads the main checkout (L973). Exit code `0`, even when a `⚠` is printed; `1` on a usage or read error.

It compares two windows of 7 calendar days (local days): the **current** one (the last 7 days, today included) and the **previous**
one (the 7 days before). Every speed indicator is printed on the same line as its **quality twin**, never alone ("fast *and* well"):

| Family | Indicator | Twin | Decision it informs |
|---|---|---|---|
| Throughput | lots ready, lots handed back per day, lots delivered (plan `done` with `finished` in the window), share of handed-back lots within their token budget | escaped defects | is the flow dropping? look for the bottleneck before adding lots; are the budgets right? |
| Corrections | median of `fix` passes per lot, share of lots with 2 passes or more | share of lots right the first time (no `fix` pass) | is the first write good enough? harden the sheet or the brief |
| Corrections | dominant causes (top 3 of the classified passes, the unclassified share apart); under it, the sub-causes of the `bug-code` passes and the dominant link (L447, [corrections](corrections.md)) | — | which link to fix |
| Lead interventions | lots handed back by a wave then finished outside it, sessions that see the application per visible lot (`ux` steps, plus the `review-small` of a small visible lot), share of visible lots reviewed by a dedicated `ux` step | escaped defects (sessions per lot only) | does the wave stop too early? does the ergonomics review cost more than one round? |

A line starts with `⚠` and ends with the decision it informs when its value is **worse than the previous window by more than 25 %**
(a drop for the throughput and the share right the first time; a rise for passes, interventions and escaped defects). No `⚠`, and the line says
why, when one window holds fewer than 5 lots for the indicator (10 steps for a wall-time duration, L280), when the previous value is zero, or when `--since` truncates a window.
A window with no lot for an indicator (no rendered lot for ready lots, no delivered lot for delivered, none at all for a window entirely before `--since`) gives `n/d` (`null` in JSON), never `0`. A **clear bottleneck** (one cause weighing at least half of the classified passes of the
current window, with at least 10 classified passes) is flagged by a `⚠` even without a trend.

- **Dating.** A journal is dated by the end of its last step (else by the creation of its wave); a journal without a readable date is left out. A correction pass is dated
  by the end of its `fix` step. The classification of a pass is `cadence corrections`' (same reading, `src/corrections/corrections.ts`): without finding to read it is `sans-constat`,
  otherwise the cause of `<folder>/.cadence/corrections.json` (a manual cause first), `non-classe` when absent from it. `perf` never classifies: run `cadence corrections --classify`, which the cause line recalls as soon as a pass with findings is unclassified. Without any model, the line below it, `origine des passes à constats`, counts the passes of the window by the kind of review that raised them (`review`, `review-small`, `ux`), read in the journals (`corrections.causes.<window>.byReview` in `--json`) (L240).
- **Escaped defects** = distinct lots with a plan note dated in the window, written after the lot was done, that starts with `QA` (after the `DD-MM` date prefix) and
  contains `bloquant` or `majeur` not preceded by `0` or `aucun`. Until a plan holds such a note the value is `n/d` ("aucune note QA reconnue : convention à fixer (L227)"). Reopened lots are not counted: the plan does not date a reopening.
- **Lead interventions.** A lot counts when its last journal (all waves of the folder) is `handed-back` or `failed` and its plan lot is `done` with `finished` on or after the day it was handed back.
  A journal joins its plan by the project name (the path of the project relative to the folder) and the `lot` field of the journal; an id `Q4/accueil-4-ux12` joins the plan lot `Q4`. Journals with no plan lot are counted aside (`N lot(s) de journal sans plan`) and never counted as finished outside the wave.
  An unreadable plan skips its project with a warning on the error output and the other projects are read; the indicators that read the plans are `n/d` only when no plan is readable.
- **Sessions that see the application.** `sessions ux par lot visible` counts, per visible lot rendered in the window, its `ux` steps that ended `ok` **and** the `review-small` steps that ended `ok` of a small visible lot (journal `small: true`): the single pass of a small visible lot is its only ergonomics review, run with the application launched (L283; measured on 24-10, 139 of 140 small lots were visible and the line showed 0.0, −97 %, a false signal). The `review-small` of a lot that is not small is only a code review and is not counted; a journal written before the `small` field counts none.
  The formula is unchanged by the light mockup (L459): the lots that now play `spec` and `maquette` before the code are expected to lower this value from 1.6 (30-10) towards 1.2, to be judged over two windows after the change; a window with no visible lot rendered leaves the line empty (`n/d`).
  `part des lots visibles revus par une étape ux` is the share of the visible lots rendered in the window with at least one `ux` step that ended `ok` (so a small visible lot, reviewed in `review-small`, is not in it). It is informational: no `⚠`, no quality twin (`interventions.dedicatedUx` in `--json`), `n/d` without a visible lot.
- **Pre-check share of `oui`** (L288). `part de « oui » du précheck` is the share of the lots rendered in the window whose journal records a pre-check verdict (`precheckVerdict`) that is `oui` (the deliverable was already there; an unproven `oui` is recorded `partiel`). Compare the current window with the previous one before and after a change of the former `orchestrate.precheck` (removed with the waves in 3.0.0) or of the pre-check criterion (the title rule of L288): a share that stays low means the pre-check costs more than it saves. A journal older than L288 has no `precheckVerdict`: its verdict is read back from the lot (`livrable déjà présent` → `oui`, pre-check finding in the brief → `partiel`, otherwise `non`), so the window before the change is measurable. A journal written since L288 whose pre-check report was unreadable (it keeps the `contrôle préalable illisible` warning, no `precheckVerdict`) has no verdict and is not counted, not read back as `non` (L293). Lots with no successful `precheck` step are not counted; informational, no `⚠`, no quality twin (`precheck.yes` in `--json`), `n/d` without a verdict.
- **Pre-check measured per lot** (L322). Under the section « Contrôle préalable », for the current window: the split `oui` / `partiel` / `non` of the rendered lots (`précheck : oui 1 · partiel 0 · non 1`); the local sessions (`précheck local : n sessions, k échecs, m min`: how many, how many ended without a usable report, wall time; a local session that ended `ok` but whose report was unreadable, so that the lot fell back on Sonnet, counts as a failure, and its line says `local échec`, `--json` `local.status: "illisible"`); the Sonnet sessions of the pre-check, which are the fallback of a local failure and the confirmation of a local `oui` (`précheck Sonnet : n sessions, t k tokens, m min`; the local model counts no token); the gain of the `oui` (`gain des « oui » : n sessions d'implémentation évitées (≈ t k tokens)`: the lots handed back without implementation, times the median of the `implement` steps of the window; without any, the tokens read `(gain en tokens : n/d)` and are `null` in `--json`); then one line per lot (`projet:lot · verdict · local échec 10 min · Sonnet 2 min, 20 k tokens`). Nothing is printed for a window without pre-check session or verdict. In `--json`: `precheck.verdicts`, `precheck.cost` (`local`, `sonnet`, `avoided`, each `{ current, previous }` as a whole) and `precheck.lots` (current window). Until 3.0.0 it was read before changing `orchestrate.precheck`: the cost of the pre-check was what it spent (`local` minutes, `sonnet` tokens), its worth was `avoided`.
- **Share within budget** (L349). `part des rendus sur budget` counts a lot against its budget **minus the share kept for the escalation** (`escalationReserve` of the journal, written by the waves until 3.0.0) as long as its escalation was not engaged: the ordinary passes stop that share earlier, so counting them against the whole budget would call a lot that hit its limit « within budget ». Once the escalation is engaged (a journal `escalation` whose issue is not `non jouée`) the share is released at run time, so all the steps of the lot, whatever their model, are counted against the whole budget. An escalation `non jouée` engaged nothing: the ordinary passes ate the share, so the lot stays counted against its budget minus the share. A journal with no `escalationReserve` (a wave before L349, or one without the former `orchestrate.escalation`) is counted against its whole budget, as before.
- **Model escalations** (L337). Under the section « Escalade de modèle », for the current window: `escalades de modèle : n lots · k conforme · r rendu malgré l'escalade · b non jouée · e en échec` — the finished lots whose journal carries an `escalation` (the former `orchestrate.escalation` of the waves, removed in 3.0.0) and how it ended: the fresh review on the escalation model was compliant (`conforme`), the lot was handed back despite it (`rendu`), the lot's budget did not cover it (`non jouée`), or an escalated session returned nothing — model unavailable to the account, cut, timeout (`en échec`, the model never judged the lot); a lot interrupted during its escalation, withdrawn from the wave (`--drop`) or stopped by an incident of the repository is counted among the lots but in no outcome, never as `en échec`. Nothing is printed without an escalation. In `--json`: `escalations` (`{ current, previous }`, each `{ lots, conforme, rendu, nonJouee, echec }`). Read it to see whether the escalation model earns its cost: many `rendu` means the stronger model does not settle what the passes could not, so the brief or the sheet is at fault.

- **Tests unstable under load** (L354). Under the section « Porte de tests sous charge », for the current window: `tests instables sous charge : n tests dans k lots (rouges dans la suite, verts rejoués seuls ; précédente m)` — the tests of the rendered lots that were red in the gate's whole suite and green when the gate replayed them alone (`instables` of the lot journal, written by the waves until 3.0.0 only for a project that declared the former `orchestrate.testReplay`, today `porte.testReplay` of [the gate](porte.md#what-the-gate-does-with-a-red)): they were neither counted nor corrected. Nothing is printed without one. In `--json`: `instables` (`{ current, previous }`, each `{ lots, tests }`). A rise says the machine is too loaded for the suite: lower the session cap or the `CADENCE_TEST_WORKERS` share before reading it as flaky tests.
- **Review findings set aside by L622 and L646** (L638). Under the section « Revues : constats écartés », for the current window: `constats de revue écartés par L622 et L646 : n sur m (p % ; précédente q %)`, then one line per wave `<wave> : n sur m (p %)`. A minor that repeats one the previous review had noted (L646) is kept as `ecarte-deja-note`: it is read in `constatsRevue` and counted in `n` with `ecarte-inchange` (L649: a reworded repeat is recognised by file and line, or file and `classe`). Each review step of a lot now keeps `constatsRevue` in its state: for every finding of the report its `texte`, `gravite`, `rang` (the rank L622 read the mark with: a narrowed lot counts the mark from rank 2) and `decision` (`compte`, `ecarte-inchange` = a major marked `inchange: true` set aside by L622, or `ecarte-hors-regle` = an out-of-rule probe expectation, L625). The rate counts `ecarte-inchange` and `ecarte-deja-note` over all kept findings of the rendered lots; steps written before L638 keep nothing and are not counted, and nothing is printed without a kept finding. In `--json`: `ecartes` (`{ current, previous }`, each `{ constats, ecartes, taux, vagues: [{ wave, constats, ecartes, taux }] }`, `taux` null without finding). A high rate does not say which rule played: read `decision` in the findings of the steps, `ecarte-inchange` for L622 (a mark that sets aside more than a reviewer would), `ecarte-deja-note` for L646 (minors repeated, which is the intended effect of L649).
- **`--since date`** is an ISO date that ignores everything before that day in both windows (a wave created before that day is not read, even if its lots end after it); a window starting before it is *truncated* (its per-day rates divide by the days covered, no `⚠`).
  It is **not** the instant of `cadence corrections --since` (waves created strictly after).
- **`--json`** prints one object `{ since, today, windows: { current, previous }, throughput, corrections, interventions, precheck, escalations, instables, ecartes, passesVisibles, sources, tokens, lotMinutes, delays, durations, cost, quality, orphans, warnings, escaladeRuns, compactagesRuns }`; every indicator carries
  `{ current, previous, change, warn, twin, lots, note }` (`twin`: the path of its quality twin, e.g. `throughput.escaped`). Same values as the text.

## Lots made by `cadence run` (L795)

Since 2.0.0 most lots are made by `cadence run`, which writes no wave journal: a week of runs only left every line `n/d` but `livrés`.
`perf` now also reads the **state file of every run** (`.cadence-run/<repo>-<id>.json`, in the folder that holds the repository: the
folder itself, the parent folder of each project and the one next to each of its git worktrees) whose repository is a project of the folder and
which names a lot (`--lot`). The repository of a run started in a worktree is its main repository, never the folder of the worktree, even once
the worktree is removed (key `depot` of its state, else git; L1139).
A state that does not parse and a run without a lot are not read; a run still going (`en-cours`, `attente`, `quota`) does not count yet.
A folder is refused only when it has neither wave journal nor run state.

- **One lot, one journal.** All finished runs of a lot make one lot journal, dated by the end of its last run. Its status is that of
  the last run: `integre` → ready, `porte-rouge`, `sans-commit`, `conflit`, `sans-porte`, `refus-integration`, `environnement-perime` →
  handed back, `plafond-cout` (L971) → handed back, `echec` → failed (a run closed by `--clore` from another state is handed back, unless it was abandoned, `--clore --abandon`, L1188: not counted).
- **A lot made both ways is counted once.** When the lot also has a wave journal, its runs are added to the latest one (their steps,
  their passes, the implement session) and that journal keeps its status when it was finished: a lot handed back by the wave and then
  finished by a run stays a handed-back lot, as `lots rendus terminés à la main` expects.
- **Correction passes** (`médiane de passes`, `au moins 2 passes`, `part conforme du premier coup`). These passes are those **the runs know**, not the reviews of the plan
  (counted apart, [below](#review-passes-per-visible-lot-l1133)): one per red gate
  handed back to the session (`corrections` of the state) and one per run launched as a correction after a non-compliant review
  (`correction_revue`). A lot right the first time has neither. Reading the git history of the plan was rejected: one `git log` per
  project per call for a figure the runs already hold. Not counted: a correction made by hand, outside any run. Run passes have no
  findings to classify: they are left out of the dominant causes (neither « à classer » nor « sans revue »).
- **Wall time** (`durée de mur run`, `lotMinutes`). Each run is one step `run`, from its `debut` to the last write of its state file
  (the run saves its final state last); waits for an answer or for the quota are inside. A run closed by `--clore` was rewritten later:
  it has no end and no duration.
- **Cost** (`coût par lot livré`). A run step costs its `cout_usd`, the amount Claude Code reports at API price, taken as is and not
  priced again by `perf.prices` (a resumed session adds only the difference from its last reported total, which is cumulative; the usage of the pass's own results, which covers that pass only, decides how the total is read, and a restarted counter is assumed only when the total drops or, without that usage, when the estimate clearly shows it, L1234);
  without a grid, a lot made by run only still gets its cost (a warning says so), a lot with no step
  carrying an amount is `n/d`, never `0` (L820). With `perf.currency` other than `$`, `US$` or `USD`, a warning says the amounts are mixed.
- **UX review.** A visible lot made by run counts one UX session when the plan holds a `raf ux` verdict for it.
- **Tokens** (L820). Since L820 each session of a run keeps its tokens in the state (`passes[].jetons`: `entree`, `ecriture_cache`,
  `lecture_cache`, `sortie`, the four counters of the `modelUsage` of its last result, all models and agents included; `revue`, the input,
  cache writes and output of the review agents the session launched, a `Task`/`Agent` call whose `subagent_type` names a review).
  A run step counts input + cache writes + output of all its sessions (the `counted` of the former wave journals, cache reads left out):
  `tokens par lot` is filled for a lot made by run, and `part des tokens de revue` is the `revue` part of those tokens. The review the
  lead runs outside the run (`raf review`) is not in it: for a lot made by run the share measures the review *inside* the run only.
  A run with one session without readable tokens (stopped before its result, or a state older than L820) counts none, never a partial
  sum; a lot with one such run among its runs has no tokens either (`n/d`), and stays out of the review share. The cost stays `cout_usd`, not priced again from the tokens.
- **Same run read twice.** A run (its `id`) read in two state files counts once: the file written last (L820).
- **Not measured.** A run state holds no review session of the lead. Nor does it record a pre-check, a model escalation,
  flaky tests or discarded review findings: when no wave journal is read, `precheck.verdicts`, `precheck.cost`, `escalations`,
  `instables` and `ecartes` are `null` in `--json` (not measured, never `0`) and their lines are not printed (L854).
- **Escalation to Fable** (L971). Under « Escalade vers Fable (cadence run, L971) », for the current window (runs dated by their end):
  `part de la dépense en escalade : 26 % (74.00 $ sur 285.00 $ ; 21 runs escaladés sur 260)` — the `cout_usd` of the runs where a
  session played Fable for a reason of L726 (3rd correction pass, two non-compliant reviews; never `--modele`, `CADENCE_RUN_MODELE`
  or the Opus limit) over the spending of all runs — then `lots rendus au lead pour plafond de coût (run.escalationCostCap) : n`, the
  lots with a run stopped by the cap ([docs/config.md](config.md#cost-cap-before-fable-runescalationcostcap)). The cost is per run, not
  per session: a run that switched to Fable mid-way counts whole. Nothing is printed without a run in the window; in `--json`:
  `escaladeRuns: { current, previous }`, each `{ runs, depense, escalades, depenseEscalade, part, lotsPlafond }` or `null`.
- **Compactions** (L1304). Under « Compactages (cadence run, L1304) », for the current window with the previous one beside it: their number,
  their minutes and how many runs were measured (`25 en 58.1 min, dont 1 de durée inconnue (3 run(s) mesuré(s) sur 4)`), then the runs above
  the threshold and their lost minutes, then one line per run that compacted or has an unreadable session,
  heaviest first, ten at most. A run in progress with no measure yet and a run refused at launch, or killed during it (no session), have
  nothing to measure: they are not in the count. Nothing is printed without a measurable run in the window; in `--json`:
  `compactagesRuns: { current, previous }`, each `{ runs, mesures, nombre, minutes, sansDuree, auDela, minutesPerdues, parRun, sansCompactage, nonMesures }`
  or `null`. Each measurable run is in one list: `parRun` (the runs with a line), `sansCompactage` (measured, 0) or `nonMesures` (no measure), the last two as `{ id, lot }`.
  How they are counted: [below](#compaction-time-of-a-run-l1304).
- **Sources.** Under `Débit`, when runs were read: `sources des lots rendus : vague n · cadence run m · les deux k` (current window,
  then the previous one); in `--json`, `sources: { current, previous }`, each `{ vague, run, both }`. It tells a slower flow from
  bigger lots made another way.

## Tokens, delays, wall time and cost (L226)

The same two windows, the same `⚠` (more than 25 % worse, at least 5 lots in each window, or 10 steps for a wall-time duration (L280: under 10 steps the change from one window to the next cannot be interpreted, `docs/perf/recalage-2026-10-24.md`), previous value not zero, no truncated window) and the same
quality twin (the share of lots right the first time) on the same line. A rise is the worse direction for each of them.

| Indicator | Reading | Decision it informs |
|---|---|---|
| tokens per lot, by estimate | median of the counted tokens (sum of `tokens.counted` of every step) of the rendered journals of the window whose lot joins the plan, one class per exact estimate (`0.5`, `1`, `2`…), a lot that went through the spec chain (a `spec`, `fiche`, `maquette` or `accept` step; 450 k is the gap of their *budget* (`SPEC_STAGE_ALLOCATION`), the measured gap is smaller, about 150 k at estimate 0.5 and 30 k at estimate 1 on 12–18-10, `docs/perf/goulot-2026-10-18.md`; on 17–23-10 the `⚠` on estimates 0.25 and 0.5 (+27 %) came with a share right the first time up from 37 to 59 %, so the reading is « heavier first write, fewer corrections », `docs/perf/recalage-2026-10-24.md`, L280) in its own class `0.5+spec`, printed after `0.5`, so that a change in the mix of lots is not read as a heavier ordinary lot (L240); a failed lot counts, a journal with no readable tokens or without plan lot does not. Each class also carries, in the JSON, `p90` and `p90Lots` (L501): the p90 (nearest rank) of the counted tokens of its rendered lots over the two windows pooled (a sliding 14 days) and the number of those lots, `null` and 0 without any; Until 3.0.0 `cadence orchestrate` raised the default budget of a lot to it. Each class also carries `carrier` in the JSON (L312): the kind of step whose tokens per lot, averaged over the lots of the class, rise most from one window to the other (`review` and `review-small` count as one step, the size of the lot picks one or the other; `{ kind, delta }`; `null` when the total per lot does not rise on average) | is the estimate calibrated? redo the split or the budgets. **The advice names the step** (L312): « la hausse est portée par l'étape `implement` (+20 k par lot) », and when the share right the first time rose in the same window the line reads « de la qualité payée, pas une estimate fausse ; juger cette étape (modèle, effort, passes) avant de recaler l'estimate » instead of « l'estimate est mal calibrée » (17–24-10 against 10–17-10: `implement` carries the rise at estimates 0.25 and 0.5, `docs/perf/recalage-2026-10-24-soir.md`) |
| share of review tokens | counted tokens of the steps whose kind starts with `review` or is `ux`, over the counted tokens of all steps of the rendered journals; a ratio, `n/d` without journal | does the review weigh too much against the writing? lighten it (`review.smallLines`, the threshold of the small lot reviewed on Sonnet) |
| delay created → done | median of `finished − created` (calendar days) of the plan lots `done` with `finished` in the window and both dates readable | is the queue growing? |
| delay done → delivery | median of the days between `finished` and the first line of the repository's `deliveries.log` on or after it (`<git common dir>/cadence/`, one repository per project, worktrees included; read without creating anything); `n/d` for a project that is not a git repository, has no log or no later line | deliver in smaller batches? |
| wall time per step kind | median of `ended − started` in minutes of the `ok` steps with both bounds readable, ranked in the window by the local day of `ended`; one line per kind seen | which step is slow? timeouts, effort or model |
| cost per delivered lot | median of the sum, over every step of every journal of the lot (all waves), of the step cost; lots `done` in the window with at least one journal | is the model chosen for each step right? |

**Price grid.** Declared in the `cadence.yaml` of the folder, per million tokens, in the money of your choice, `input`, `output` and `cacheRead` mandatory for a declared model, `cacheWrite` optional (L704). The same grid prices `cadence cost` ([cost](cost.md)). The key is any model name, the ones `@<model>` and the former `orchestrate.escalation.model` took (`sonnet`, `fable`, a full identifier…), and a step is priced by the model its journal records, by exact name:

```yaml
perf:
  prices:
    sonnet: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 6 }
    opus: { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 30 }
    haiku: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 2 }
    fable: { input: 5, output: 25, cacheRead: 0.5 }   # no cacheWrite: 5 × 2 = 10, and a warning
  currency: "€"   # optional
```

`perf.currency` (optional, a non-empty text such as `€`, `$` or `USD`) is written after every amount (`4,50 €`, and in the JSON as `cost.currency`); without it no symbol is imposed and the amounts print bare (`4,50`), the cost column of the former waves table being named `coût`. A grid entered in dollars is thus no longer shown as euros.

`cacheWrite` is the price of a cache write. Absent, it defaults to the input price × 2, the one-hour cache that Claude Code sessions write
(1.25 for the five-minute cache: declare it), and `perf` and `cadence cost` print on the error output
`perf.prices sans cacheWrite pour <models> : écriture de cache chiffrée à l'entrée × 2 …`.

An unknown key (under `perf` other than `prices` and `currency`, or under a model), an empty or non-text `currency`, a negative or non-numeric price, or an unreadable file refuses the command before any journal is read (`raf: …`, exit 1, no output).
Without `perf.prices` (absent or empty) the cost is `n/d` and a warning says where to declare it; the other indicators are served.

The same grid priced the waves until 3.0.0 (L529); it now prices the runs of `cadence run` and `cadence cost`.

**Cost of a step** = `input` × input price + `cacheWrite` × cacheWrite price + `output` × output price + `cacheRead` × cacheRead price, per million tokens, at the price of the step's own model, the rule of `cadence cost` (L704; until then a write was priced at the input price, half its one-hour price, while writes were a third of the cost of the bench 2026-11-10-1551). Assumptions written in the sheet (`docs/specs/perf-tokens-delais-cout/fiche.yaml`, R8):
a step that only carries `counted` (an old journal) is split 90 % cache write, 10 % output, no cache read (`counted` is input + cache writes + output, and the input outside the cache, about a hundred tokens per session, is neglected as in `cadence cost`; L704, it used to be 90 % input);
a step without any readable token costs 0 € (the lot stays in the population); a `local` step costs 0 € whatever its counters (outside quota and budget) and needs no price.
A lot with a step of a model that has no price in the grid (or no readable `model`, named `inconnu`) is never priced without it: it is left out of the cost, counted apart, and a warning on the error output names the model and the number of lots; delivered lots without any journal are counted aside (`N lot(s) livré(s) sans journal`). No `⚠` on a cost that is `n/d`.

**Usual wall time of a lot** (L414). `--json` only: `lotMinutes` is the median wall time of a rendered lot, in minutes (start of its first step to end of its last, journals without a readable start or end left out), per size class under the same keys as `tokens.byEstimate` (`0.5`, `1`, `0.5+spec`…), in the Indicator format, with `warn` always false and `twin` null (a duration has no direction of its own and no quality twin). It is printed in no line and raises no `⚠`: the lots panel of the HUD (`/hud lots`, `docs/cadence-hud.md`) reads it as « the usual time of a lot of this size » and compares it with the elapsed time of each lot in progress.

No indicator of produced volume (lines of code, commits, total tokens or euros of a window) is printed or exposed: only per-lot medians, median durations and shares come out. Tokens and euros compare lots of the same size; they never set a spending target.

## Delivery quality and the tour header (L227)

`cadence deliver` appends one line `day sha [class] reason ⏎ line ⏎ line` to `<git common dir>/cadence/deliveries-failed.log` for every failure after the lock is taken (script, CI, deploy or check; the reason is the first line of the failure message, the class one of `refus`, `ci`, `deploiement`, `verification`, and up to 5 bounded lines of the failing command's output follow, see [deliver](deliver.md)). A green delivery or a refusal before the lock writes nothing there; `deliveries.log` is unchanged. A failed write of that log leaves the exit code and the failure message of the delivery as they are and adds the warning `deliver : journal des livraisons rouges non écrit : <cause>` on the error output. An exception or a crash of `deliver` writes no line.

| Indicator | Reading | Twin | Decision it informs |
|---|---|---|---|
| red deliveries | lines of every project's `deliveries-failed.log` dated in the window; a repository without the file counts `0` (not `n/d`), an unreadable line, or an unreadable file, counts nothing; printed on the « livrés » line | delivered lots | the delivery breaks: fix CI, deploy or checks before adding lots |
| blocking QA findings | plan notes dated in the window, on a lot already `done` at the note's date, that start with `QA` and contain `bloquant` not preceded by `0` or `aucun` (`majeur` alone does not count); counted note by note, unlike the escaped defects; `n/d` until a note is recognised; printed on the escaped-defects line | escaped defects | the review lets serious defects through: harden the review before delivering more |

Both are judged like the other indicators (`⚠` above +25 %). For red deliveries the sample is the deliveries of the window, green and red (at least 5 per window); for blocking QA findings it is the plan lots `done` in the window (at least 5 per window). `--json` adds `quality: { redDeliveries, qaBlocking }` (Indicator format, `twin` `throughput.delivered` and `throughput.escaped`); every other key is unchanged, and `throughput.delivered.twin` stays `throughput.escaped`.

**Red deliveries by class and project** (L282): when the current window holds at least one red delivery, `cadence perf` prints under the « Débit » section two lines, `livraisons rouges par classe (fenêtre courante)` and `livraisons rouges par projet`, each sorted by count (ties: refus, CI, déploiement, vérification, then `non classée` for lines whose class is unknown). `--json` adds `quality.reds: { current, previous }`, each `{ count, byClass: { refus, ci, deploiement, verification, inconnue }, byProject: { <project>: { <class>: n } } }`; the other keys are unchanged. **Lines written before the class** (L331): a line with no `[class]` is classed from its wording, the one `deliver` writes itself — `script de livraison en échec (code 2)` → refus, any other code (or a timeout) → déploiement, `déploiement en échec` → déploiement, `CADENCE_DEPLOYED_FILE …` (declared sha invalid or unreadable) → déploiement, `CI en échec` / `CI non terminée après N s` / `gh run list en échec` / `aucun run CI pour ce sha après N min` → ci, `vérification en échec` → verification; the wording must start the reason. Any other line stays `non classée`. The deduction happens at read time: `deliveries-failed.log` is never rewritten. The reason itself (the last lines of the failing command's output) stays in `deliveries-failed.log`: read it there.

`cadence lead tour` prints the `⚠` lines of `perf` as its **perf header** (see [lead tour](lead.md#lead-tour)).

## Inspection of a day's runs (L627, L854)

`cadence inspect [folder] [--jour AAAA-MM-JJ] [--json]` reads the runs of `cadence run` of the last day that has runs (or of
`--jour`), with no model and no write. Until 3.0.0 it read the journal of a wave; the waves were removed (L850-L856) and
the table now counts the minutes of each lot, of its gates and of its sessions. It replaces what the `inspecteur-travaux` agent did by hand on 05-11.

- **Time per lot.** For each `projet:lot` whose runs ended that day: the runs and their wall minutes (start → end of each run),
  the gate minutes and the number of gates (`n/d` for a run without `portes`, before L838, never 0), the Claude Code sessions played,
  the mode of its runs (`leger`, `complet`, `n/d` when the state does not say),
  the corrections by the level that caught them (`porte`: a red gate handed back to the session; `revue`: a correction run after a
  non-compliant review) and the final state of the last run (`integre`, `fini-sans-integration`, `porte-rouge`, `conflit`…). A run finished with `--sans-integration`
  is read like an integrated one; closed later, it keeps the day and the end it wrote itself, here as in the windows of `cadence perf` (compactions, escalation) and `corrections --until`.
- **What each run had to read** (L1276). One line per run with pieces to read in full before any write: its mode, their number, total size
  and each piece with its size at launch, heaviest first (`pièces alpha:L1 (r1, mode complet) : 3, 82,2 Kio : docs/norme.md 79,2 Kio, …`);
  an image that a Markdown or HTML piece cites, which the reading hook also requires, is listed and counted;
  a run started before L1276 did not record the sizes: `taille n/d`, never 0.
- **Compactions of each run** (L1304). The day's total (`compactages : 22 en 54 min, sur 1 run(s) mesuré(s)`), then one line per run that
  compacted or has an unreadable session: `compactage alpha:L1 (r1) : 22 fois, 54 min (22 % du run), au-delà du seuil de 10 %`. A run refused at launch has no session: it is not in this count. See [below](#compaction-time-of-a-run-l1304).
- **Losses by cause**, seven categories: `porte rouge`, `rendu au lead`, `refus d'intégration`, `conflit`, `correction après revue`,
  `compactage` (« compactage au-delà du seuil », its minutes; not added to a run whose whole duration is already lost; counted once with the correction of a [red gate](#red-gate-time-l1386)) and `reprise du lead`. The lead's by-hand takeovers are read from git: in each project of the folder, a commit whose subject is
  `plan: <lot> … (correctif du lead)` or `… (rebase du lead)` is one `reprise du lead`, dated by the commit, with no minutes (git does not
  say how long the lead worked); a folder without git gives none. A run handed back `environnement-perime` has two labels (L1105):
  `environnement périmé à la porte` (its session worked, its gate found the environment stale) and `environnement périmé au lancement
  (aucune session, 0 $)` (refused by the launch check, `npm ci` interrupted included), so « no run stale at its gate this week » can be
  read; a plan lot whose title holds `environnement périmé` treats both. A run handed back `sans-commit` has two labels too (L1236):
  `run sans commit` (its branch has no commit, files left or not) and `run au travail laissé hors du commit` (it committed, but a pass —
  work, gate correction, review pass of `run.loop`, contract resume — left files out of its commit), read from the detail of the state.
- **Minutes already counted.** Under `porte rouge` or `compactage`, `N min retirée(s) du total perdu` gives the minutes that another loss of the
  same run already counts (L1386): they stay in the cause, and are taken out of the day's `min perdues`. The other causes each count the whole
  run: a correction after review that ends `porte-rouge` is still counted under both.
- **Recurrence.** A cause (same category, same label) already seen on one of the 30 previous days with runs is a `RÉCIDIVE` and comes
  first. Its line names the plan lot that treats it (a lot not dropped whose title holds the cause), or gives the ready
  `raf add --estimate 0.25 -- "<cause> : <mechanism> ; mesure : …"`; a lot finished after the inspected day could not act on it, and the
  line reads `traitée après ce jour : <lot> (…), à mesurer sur les runs suivants` (L741).
- **Lead tour.** `cadence lead tour` prints one `⚠ inspect <day> : récidive « … »` line after the project lines when the last day of runs
  has a recurrence; nothing otherwise.

`--json` gives `compactions` (per run that played a session: `count`, `minutes`, `unknown`, `missingSessions`, `share`, `threshold`, `lost`), `lots` (each with `fixes` and `readings`: `run`, `mode`, `pieces` as `{ path, bytes }`, `bytes`), `causes` (with `seenIn`, `planLot`, `proposal`, `alreadyCounted`, and for a measured `porte rouge` `parts` as `{ gate, fix, replay }` and `noGreen`), `totalMinutes` and `lostMinutes`.

## Review passes per visible lot (L1133)

`Revues : passes par lot visible` gives, per window, the median number of review passes of the visible lots finished in it. The target is 2
at most. A `⚠` is printed when the median of the current window exceeds it, and each lot above it is listed:

```
Revues : passes par lot visible
⚠ passes de revue par lot visible : médiane 3 sur 1 lot(s) (précédente n/d ; cible 2 au plus)
  au-delà de la cible : cadence:L1011, 3 passes
```

- A pass is a decided verdict (`conforme` or `non conforme`) of the plan: `review` and the earlier ones in `prior_reviews` (L1140). An undecided
  review is not counted.
- The review of a sub-task is recorded on its parent lot, so it counts there: a lot reviewed in four sub-tasks has at least four passes.
- A lot without a review in the plan is left out. The section is absent when neither window has a reviewed visible lot.
- Lots reviewed before L1140 kept only their last verdict: their passes are undercounted (L1126 had 6, the plan holds 1).
- In JSON: `passesVisibles.current` and `.previous`, each `{ lots, mediane, cible, auDela: [{ project, lot, passes }] }`.

## Red gate time (L1386)

`cadence inspect` used to count a red gate for its own duration: 6.6 min for a gate red after 395 s, when the session then had to correct
and replay a gate of 854 s (ticket #107). The loss now goes from the start of the red gate to the next green verdict of the same run:

```
- porte rouge · tests rouges à la porte : 51.6 min, 1 fois, 1 lot(s) · détectée à : porte
    porte rouge 6.6 min + correction et attentes 30.8 min + porte rejouée 14.2 min
```

- **Three parts**, whose sum is the loss: the red gate (`gate`), the correction and the waits up to the start of the next gate (`fix`), the
  green gate that closes it (`replay`). A green gate is one the run moved on with, targeted or complete.
- **Several reds in a row.** Each one stops where the next starts; end to end they cover the time up to the green once.
- **No green.** The loss goes to the end of the run, and a line says so: `1 porte(s) rouge(s) sans porte verte ensuite : comptée(s) jusqu'à la fin
  du run`. The end is the `fin` step the run wrote, otherwise the end read from its state. A green of another run of the lot closes nothing.
- **Not measured.** The times come from the end of each gate, in the state since 3.6.0. An older run, or times that contradict each other, is
  `n/d`, never the red gate alone. A correction that answers no gate (a red regeneration) is `n/d` too: the state has no time for it, and it may
  already lie between a red gate and its green.
- **Never twice with a red gate.** A run already lost whole (`porte-rouge`, correction after review…) takes its red gates out of the total. The state does not
  say when a run compacted: the lost compaction minutes that fit in the corrections are taken out too, so the total can be low, never double.

## Compaction time of a run (L1304)

On 29-12 a run of 246 min spent 54 min (22 %) in 22 compactions, and `cadence inspect` said 0 min lost (ticket #106). At its end,
`cadence run` reads the transcripts of all its sessions and keeps the measure in its state (`compactages`); `inspect` and `perf` read it there.

- **Counted**: the `system` / `compact_boundary` entries of the main thread, with `compactMetadata.durationMs`. A sub-agent compacts its
  own context, often while the thread goes on: not counted.
- **Unknown is never 0.** An entry without a duration is counted and said `durée inconnue`; a session whose transcript is gone is said
  (`n session(s) sans transcription lisible`); a run with no readable transcript, or finished before L1304, is `non mesuré`.
  A run in progress, or refused or killed at launch, has nothing to measure: it is not said `non mesuré`.
- **Lost time.** Strictly above `run.compactLossPercent` of the run's wall time (10 % by default, [config](config.md#compaction-time-as-lost-time-runcompactlosspercent)), the
  minutes are lost time in `inspect` and `perf`, and the end line of `cadence run` gives them. The wall time is the one of that line, from the
  start of the run: time spent waiting for an answer or for the quota is in it, and lowers the share. The share is compared as printed, to
  one decimal: 10.04 % reads `10 %` and is not above 10 %. `perf` counts the minutes of every run above the threshold; `inspect` leaves out
  those of a run whose whole duration is already lost (a failure, a correction after review), and takes out of its total those that fit in the
  correction of a [red gate](#red-gate-time-l1386), so its figure can be lower.
