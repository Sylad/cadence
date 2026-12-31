[← cadence](../README.md)

# Claude Code skills

As a plugin:

```
/plugin marketplace add Sylad/cadence
/plugin install cadence@cadence
```

gives `/cadence:session-start`, `/cadence:session-close`, `/cadence:deliver`,
`/cadence:lead`, the `ux-reviewer`, `code-reviewer` and `qa-reviewer` agents, the `livreur` delivery agent and the
[retour → geste hook](lead.md#the-retour--geste-hook) (`hooks/hooks.json` at the root of the plugin: `cadence claude-hook retour` after every Bash
command, `cadence claude-hook attente` and `cadence claude-hook pipe` (L502) before it; each line lets the call through when `cadence` is not on the `PATH`, so the plugin needs `@sylad/cadence` installed). Or copy them into the
repository with `cadence skills install` (to `.claude/skills/cadence-*` and
`.claude/agents/cadence-*.md`; the hook is **not** copied, it comes with the plugin only; `--dir` for another `.claude` folder,
`--force` to overwrite a copy that differs from the package's text, a local edit or an
earlier version never edited: the command compares the copy to the text it installs, not to the
version that installed it).

## What the installed plugin holds

Claude Code copies the plugin's `source` folder whole into `~/.claude/plugins/cache/cadence/cadence/<version>`, following
symbolic links. Since L1079 that folder is `plugins/cadence/`, not the repository root: it holds only links to
`.claude-plugin/plugin.json`, `skills/`, `agents/`, `hooks/`, `LICENSE` and `NOTICE`. An installed version weighs about
230 KB instead of ~150 MB (`node_modules`, `.cadence/`, `docs/`, `test/`, `v2/` are no longer copied). The plugin runs no
file of its own: its hooks call the `cadence` of the `PATH`, the npm package. There is no build step; the links are
versioned (mode 120000), so a clone of the repository recreates them. `test/plugin-installe-l1079.test.ts` checks the list,
the targets and the size. To measure it, install from a local copy of the repository with a separate configuration folder:

```
CLAUDE_CONFIG_DIR=/tmp/cc claude plugin marketplace add "$PWD"
CLAUDE_CONFIG_DIR=/tmp/cc claude plugin install cadence@cadence
du -sh /tmp/cc/plugins/cache/cadence/cadence/*
```

A new file the plugin must load goes under `skills/`, `agents/` or `hooks/`, or gets its own link in `plugins/cadence/`.

- **session-start**: reports the facts briefly, proposes three lots from the
  plan, then waits for your priority — nothing starts before your answer.
- **session-close**: plan hygiene, clean repository, a cleanup proposal for stale
  working files (`session.clean` patterns, older than `session.cleanDays`; never
  anything git tracks, a git repository or a folder holding one, anything under
  `.git`, a bare repository or separate git directory or anything inside one,
  anything behind a symbolic link a `*` matched (only the link itself), a hidden `.xxx` name a `*` would not match, nor anything it could not
  read entirely — it asks before deleting), memory limited to what the
  repository does not say, new skills or agents proposed but never created, three
  lines for next time.
- A project with its own tooling keeps it: its plan is read where it is (`plan:`),
  its delivery script is called by `cadence deliver` (`deliver.script`), its
  morning and evening scripts feed the session report (`session:`), and its own
  skills can become one-line aliases of `session-start` / `session-close`.
- **deliver**: dry run, delivery, and on failure the cause fixed rather than a
  blind retry; after a green delivery that changes what a page shows or what it
  is served, the `qa-reviewer` agent walks the delivered app. Without a `deliver:` key the skill says what `cadence deliver` does: it refuses before any step and never runs a `./livrer.sh` by itself ([deliver](deliver.md)).
- **lead**: from a folder holding several projects, `cadence lead tour` (a program,
  no model: see [lead tour](lead.md#lead-tour)) prints one line of facts per project, you choose the priorities, the lots are delegated with
  `cadence run` (one fresh session per request in its own worktree — test first, commits citing the lot, the gate played by
  the program, no push — reviewed by the `code-reviewer` agent; a lot with `screen: page` first gets its sheet, mockup review
  and [acceptance tests](acceptation.md), see [spec](spec.md#spec-step-design-first-steps-delivered)), re-verified by the lead, then delivered
  one project at a time; a delivery that changes what a page shows or what it is
  served is then checked in the running app by the `qa-reviewer` agent, whose
  blocking findings come back to you. As many
  subagents as the session cap at most (2 by default, `CADENCE_MAX_SESSIONS`), the ones it starts by hand declared with `cadence lead hold`, never two in the same repository but two `cadence run`s on lots whose declared files do not overlap (L892, [lead](lead.md#two-lots-of-one-repository)). The whole flow is drawn in
  [docs/lead.md](lead.md); how a lot, a run, the lead and the service of cadence itself fit together, in three figures, is in
  [docs/fonctionnement.md](fonctionnement.md).
- The **orchestrate** skill and the `spec-writer`, `acceptance-writer` and `precheck-reader` agents were removed with the waves in 3.0.0 (L856).
- **ux-reviewer** (agent): captures at the widths of `ux.widths` (default 390, 1440 and 1920 px, [config](config.md#review-widths-uxwidths)), each at least once without and once with classic scrollbars
  (`ignoreDefaultArgs: ['--hide-scrollbars']`, [probes](sondes-interaction.md)), findings grounded in a
  named rule (Nielsen, WCAG 2.2 AA) or a measurement, ranked, turned into
  `raf add --parent` sub-tasks, and a one-line verdict for `raf ux`. **Useful surface (L1190):** at the largest width, the main
  figure of a panel (chart, map, diagram, table) must cover at least 50 % of its container, measured on what is drawn (an `<svg>`
  letterboxed by its `viewBox` counts for its drawing, not its box); below, a major finding (`qa-reviewer` measures it too). It never
  edits code. Read-only for real: its `tools:` list is `Read, Grep, Glob, Bash` and the
  Playwright tools (`mcp__playwright`, and `mcp__plugin_playwright_playwright` when the
  browser comes from the Playwright plugin) — no `Edit`, no `Write`. When its brief names a capture directory it gives its captures that absolute path (a bare name would land in the repository); otherwise a path under `.playwright-mcp/` (e.g. `.playwright-mcp/page-home.png`; the Playwright MCP resolves a bare file name against the repository, where it would land at the root); `qa-reviewer` follows it too.
  **Delivery grid (L513):** on the `ux` step and when reviewing an existing screen (not in mockup or conformity mode; for a visible fix, L633, only on the elements the diff touches) its checklist carries a five-point grid — visible focus, `prefers-reduced-motion`, `cursor: pointer` on clickable elements, no emoji used as an icon, no horizontal scroll at 375, 768, 1024 and 1440 px (a width it could not render goes to `nonVerifie`; a failing point follows the blocking / major / minor scale) — and a static check of AI tics, seven of the 16 rules of `detect.mjs` (Apache-2.0, attribution in `NOTICE`; the other nine are not kept, reasons in the agent) applied by reading the diff without running it. Each tic is a finding `T1`, `T2`… (file, line, named rule, severity); none gives `tics d’IA : 0 constat`, no front file `non applicable`; a tic that is a choice of the product's charter is not a finding. The grid is not repeated in the short reply. Without a `Report file:` line (the `ux` step of the former waves, removed in 3.0.0, whose structured report has no checklist and whose schema is unchanged), a point that could not be checked goes to `nonVerifie` and the `verdict` line ends with the tally of the grid and the tics line (`grille 5/5 — tics d’IA : 0 constat`).
  **Of the lot or pre-existing (L891):** in conformity mode and in the UX step of a visible lot, each finding is sorted: of the lot (its commits, mockup or sheet) or pre-existing (already there at the lot's base, with the evidence). Only the lot's findings make the verdict; a pre-existing blocking or major defect is proposed as a lot of its own (`raf add`, no `--parent`) and never blocks. From the second review, a major on a point no fix changed and the previous review missed is a follow-up, not a block. The verdict line names the rank of the review (`conformity review 2`), so the plan shows the count per visible lot (target: 2 at most).
  **Short reply (L452):** with a `Report file: <absolute path>` line in the brief it answers in 15 lines at most (`Verdict:`, `Findings:` with
  the rule or measure of each, `Not verified:`, `Sub-tasks:`, `Pre-existing:` in conformity mode and the UX step, `Report:`, `Captures:`) and writes the full report to that file (outside the repository, verdict last).
- **code-reviewer** (agent): any stack; given a repository and a lot id, it reads
  the diff itself from the commits that cite the lot — not the author's summary —
  and the project's CLAUDE.md, when there is one, for its conventions; findings grounded in a
  measurement (a failing command, changed code without a test, a duplicated
  block, dead code) or a named rule, each with `file:line` and a concrete
  scenario; real defects only, ranked, what it could not verify, and a one-line
  verdict for `raf review`. It looks for the scenario that breaks (L1130): the concurrent sequence and the stale datum for each write,
  two distinct inputs with the same result for each comparison, and a reproduction in a temporary directory before a requirement on
  code is said held; the report lists them under `Scenarios tried`. It takes the lot's commits from `raf commits`, never
  runs a build whose output is used live, and never edits code. A README or usage
  documentation that does not follow the lot's change is a *major* finding.
  **Short reply (L440):** both reviewers answer in 5 lines at most (`Verdict:`, `Blocking:`, `Follow-ups:`, `Report:`) when the brief
  carries a `Report file: <absolute path>` line, and write the full report to that file (outside the repository, verdict last);
  the lead reads it on demand. With no such line the report is complete, as before.
- **doc-keeper** (agent, L306): any stack; given a repository and a lot id, it reads the diff of the lot and the
  project's map of documents (`docs.sync` of `cadence.yaml`, README, `docs/`, CHANGELOG, news entries), says which
  documents must change and where, then updates them in a writing session (explicit paths, `docs(<lot>): …`) or
  only lists them in a read-only one. The lead calls it before the review when `docs.sync` reports a
  document behind the lot. A document outside the repository only when the project's
  `cadence.yaml` names it (`docs.articles`): the agent then proposes a lot for that repository's plan and never writes it
  ([news](news.md#the-librarian-doc-keeper)).
  **Short reply (L452):** with a `Report file: <absolute path>` line in the brief it answers in 15 lines at most (`Verdict:`, `Findings:` with
  the rule or measure of each, `Not verified:`, `Sub-tasks:`, `Report:`) and writes the full report to that file (outside the repository, verdict last).
- **reference-analyst** (agent, L265): given the folder of a document registered by `cadence ref add` and the file to
  write, it looks at every rendered page whole, then every zone at full resolution, measures with `cadence ref measure`
  (never by eye), copies every text verbatim, links each figure to the passages that cite it and writes one reading in
  the format of `templates/inventaire.json`, validated by `cadence ref check`; what it cannot read for sure is
  `incertain` with its cause, what the document does not show is a `silence`. Its tools are `Read`, `Write`, `Bash`,
  `Grep`, `Glob`: it writes only its reading, never the tokens (the program counts them), never an expected inventory, and it never opens
  another file of `lectures/` (L266: with `--double`, `cadence ref analyse` launches it twice, readings A and B, which must stay independent).
  `cadence ref analyse` launches it ([ref](ref.md#cadence-ref-analyse-documentpdf---sections-3-59---slug-name---model-sonnetopushaiku---model-b-sonnetopushaiku---seuil-30---double)).
- **reference-planner** (agent, L367): reads an inventory and the plan, starts from `cadence ref coverage`, and **proposes** lots that cite the ids they cover, each feasible or blocked (the missing datum or service named) with its dependencies. Its tools are `Read`, `Grep`, `Glob` and `Bash`: it creates no lot and writes no file, the lead decides ([ref](ref.md#planning-the-coverage-the-reference-planner-agent)).
- **reference-verifier** (agent, L266): the third look of `cadence ref analyse`. It receives only the elements that one of the two readings wrote and the
  other did not, each with the rendered page and a crop of its zone, and answers `confirme` or `ecarte` with a reason, measuring with
  `cadence ref measure` rather than by eye and never guessing (what it cannot tell is `ecarte`). Its tools are `Read` and `Bash`: it writes nothing and never sees the readings
  ([ref](ref.md#cadence-ref-analyse-documentpdf---sections-3-59---slug-name---model-sonnetopushaiku---model-b-sonnetopushaiku---seuil-30---double)).
- **livreur** (agent, L439): the lead's delivery agent. Given one ready lot, its sha and the base URL of the app, it checks the sha (ancestor of HEAD, no lot that is not done below it, not already in `origin/main`), then runs `cadence verify --gate --sha`, the UX verdict according to `lead.ux`, `raf done` with the plan commit it prints, `git push origin <sha>:main` and `cadence deliver`, and hands back one line (`L84 livré 3d6edf4, QA à lancer <url>`) or one `Question : …`. In a repository without a `deliver` key and without a delivery script (L744; an undeclared `./livrer.sh` gives a question, L754: `cadence deliver` refuses without the key and never guesses a script) it pushes the sha and the plan commit (by its own sha), runs no `cadence deliver`, nothing to deploy, and says it in one line (`L84 poussé 3d6edf4 avec le commit du plan 9a1b2c3, rien à déployer (pas de clé deliver)`). Its tools are `Read`, `Grep`, `Glob` and `Bash`: no `Agent`, no `Edit`, no `Write`; it never launches the `qa-reviewer`, `raf review` or a force push ([lead](lead.md)). It runs on **Sonnet** (`model: sonnet`, L757), the only agent that declares a model since `precheck-reader` was removed in 3.0.0; the others inherit the session's. Measure: Opus tokens per delivery before/after, read with `node scripts/jetons-agents.mjs` ([measure](mesures/modele-agents-l757.md)).
- **qa-reviewer** (agent): any web app (read-only like `ux-reviewer`: same tool list, no `Edit`, no `Write`; each page and width walked once
  without and once with classic scrollbars, `ignoreDefaultArgs: ['--hide-scrollbars']`); given a repository and a base URL (and
  optionally a lot id, to walk only the pages it touched — those that call the
  changed endpoints, those of the screens it changed, the pages that consume the services the lot changed,
  and the home page; a backend-only lot stays in scope, and when the lot changes no route
  and no screen, or the endpoints cannot be mapped to pages, every page is walked; the others are named « Not walked »), it opens each page of
  the project's expectations file in a real browser at the widths of `ux.widths` (default 390, 1440 and 1920 px) and
  measures: expected content present and non-empty, no error or missing-data
  message, every API call answered 2xx with a non-empty body, no console error,
  no broken content image. It reads the page as text first and takes a capture only for a gap. It works in its own browser context (its own profile, named after the app, a suffixed one when that profile is already open elsewhere), launched by a Node script with `launchPersistentContext` rather than through the shared MCP browser tools — the script loads `playwright` from a package already on the machine (`CADENCE_PLAYWRIGHT`, the app's `node_modules`, the package of the wave's Playwright MCP server, else the newest npx cache), falls back on the installed Chrome (`channel: 'chrome'`) when the bundled Chromium is missing, never installs anything, and without a loadable Playwright the pass is reported under « Not verified » rather than done with the shared tools: several QA passes can run together without sharing a browser or reading each other's tabs (L511). Findings are defects (a line of the expectations
  broken, or a universal check failing with a visible effect, with or without an
  expectations file), suspects (it looks like missing or wrong data and no
  expectation settles it) or noise (a console error or a failed request with no
  visible effect, ranked minor) or already planned (an open lot covers it: returned in one line, the lot id and its title), ranked, each with
  the route, what was expected, what was measured and the evidence; pages checked
  N/N, follow-ups as `raf add` lines, what it could not verify, a one-line
  verdict. Read-only: GET only, no login, nothing submitted; it stops at a PIN.
  **Short reply (L440):** both reviewers answer in 5 lines at most (`Verdict:`, `Blocking:`, `Follow-ups:`, `Report:`) when the brief
  carries a `Report file: <absolute path>` line, and write the full report to that file (outside the repository, verdict last);
  the lead reads it on demand. With no such line the report is complete, as before.
