[← cadence](../README.md)

# Acceptance tests of a screen (`acceptation-<lot>.json`)

A lot that adds or changes a screen can carry **acceptance tests**: one or more cases per rule of its
[screen sheet](spec.md), written from the sheet and the mockup only, committed **red** before the code, and kept out
of the ordinary test run until they turn green. cadence does not write them; it runs them, seals them and refuses to
close a lot whose acceptance is still red. This page replaces the acceptance part of the old `orchestrate-spec.md`
(removal of the waves, 3.0.0).

## Who writes them

A session **other than the one that codes the lot**, from the sheet and the mockup, never from the implementation
(a session that codes tests what it did, not what the sheet says). Since 3.0.0 the `acceptance-writer` agent is gone
with the waves (Q3 of the removal study): the lead asks for them in their own `cadence run` (« write the acceptance
tests of the rules R1-R4 of `docs/specs/<screen>/fiche.yaml`, red, without code »), or writes them by hand, before or
while the lot is coded. The test names are the ones the sheet plans (`regles[].tests`, e.g.
`R3 — erreur : message et bouton Réessayer`); the selectors are the `data-testid` of the fields.

### Classic scrollbars

A browser test (`e2e: true`) of a screen runs **at least once without and once with classic scrollbars**. Playwright launches
Chromium headless with `--hide-scrollbars`: the bars take no width there, and the defects they cause (a list squeezed, a bar shifted
by the ~15 px of the scrollbar) never show; users on Windows and Linux, and on macOS with a mouse, see them. The Playwright config
of the project declares two projects, and the brief of the run that writes the tests says so:

```ts
// playwright.config.ts
projects: [
  { name: 'scrollbars-hidden', use: {} },
  { name: 'scrollbars-classic', use: { launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } } },
],
```

A test that measures a width or a position checks, in the `scrollbars-classic` project, that the bar is really there
(`innerWidth - document.documentElement.clientWidth > 0` on a page that scrolls) before trusting its measure.

## The file

One file per lot, next to the sheet under `porte.spec.dir`: `<spec.dir>/<screen>/acceptation-<lot>.json` (the id is
reduced to `A-Za-z0-9._-`: `app/L7` gives `acceptation-app-L7.json`; an older `acceptation.json` is still read by its
`lot` key).

```json
{ "lot": "L7", "fiche": "docs/specs/inscription/fiche.yaml", "fichiers": ["test/acceptation/inscription.test.ts"], "vert": false }
```

- `fichiers`: the test files, each one **new** (tests added to an existing file would leave the ordinary run with it).
- `vert`: `false` while the lot is not done; only `cadence spec green` sets it to `true`.
- `regles` (optional, L552): the ids of the rules this lot owes on a sheet shared by several lots (`["R2", "R3"]`).
- `e2e: true` (L203): browser tests that need the build; they stay out of the unit run even once green.
- `empreintes` and `resceaux` are written by cadence (the seal, below), never by hand.

## Out of the ordinary run while red

Red tests committed would fail `porte.test` and the CI of every other lot. The runner configuration shared by the gate
and the CI therefore excludes the files of every acceptation at `vert: false` (and of every `e2e: true`), and only the
**dedicated command** runs them. `templates/acceptation-runner.mjs` is the helper to copy into the project:
`acceptationIgnored()` (Vitest `exclude`; `acceptationIgnored(root, dir, 'regex')` for Jest
`testPathIgnorePatterns`) and `acceptationOnly()` (the `include` of the dedicated config, read from
`CADENCE_ACCEPTATION`).

```yaml
# cadence.yaml — one command, or a list of runners (L189)
porte:
  accept:
    - cd frontend && npx vitest run -c vitest.acceptation.config.ts
    - cd backend && npx jest -c jest.acceptation.config.js
```

cadence runs each command from the repository root with `CADENCE_ACCEPTATION` (the absolute path of the lot's file,
also substituted for `{acceptation}`) and `CADENCE_ACCEPTATION_ROOT` (the folder of the command's leading
`cd <folder> &&`, else `.`). A command takes only the listed files under its root; a listed file under no root is
refused. A string keeps the repository as its root, a list (even of one) derives each root: the two forms are not
interchangeable. By hand: `CADENCE_ACCEPTATION=<path of the file> CADENCE_ACCEPTATION_ROOT=<root> <command>`.

## Green, sealed, closed

- **`cadence spec green <lot>` (L366, L526).** A red acceptance must first hold the test of at least one negative rule
  of its sheet (`negatif: true`, what must not happen, L759, [spec](spec.md#negative-criteria-l759)); otherwise the
  command refuses (exit 2) before running anything — only a warning when the sheet predates the rule (no `negatif: true`
  at all, first committed before 2026-12-07). Runs `porte.accept` on the lot's files. Green: seals each listed test
  (its git fingerprint goes to `empreintes`; one changed since an earlier seal is resealed and logged in `resceaux`),
  sets `vert: true` and commits the file alone, citing the lot. Red: nothing changes, exit 1. A lot already green and
  sealed prints « déjà vert ». The files then join the ordinary run and the CI.
- **`raf done <lot>`** refuses a lot whose acceptance is `vert: false`, naming the file and `cadence spec green`;
  `--force` closes it anyway with a warning.
- **A sealed test that contradicts the sheet: `cadence spec reseal <lot> <test>… --reason "…"` (L200).** Correct the
  test in the working tree (the sheet unchanged, or amended only by commits that cite the lot), then reseal: the new
  fingerprint and the reason go to `resceaux`, the reason also in a note of the lot. Only the named tests; any other
  listed test changed since the seal refuses the whole command. For a delivered lot, `--porteur <lot in progress>`
  names the lot that carries the change (L229).
- **A sheet commit outside cadence (L729).** A commit that cites no lot of the plan and amends the sheet refuses the
  reseal until it is acknowledged by `raf ignore <sha> --reason "…"` (plan committed); it is then admitted and written
  in `resceaux` under `amendements`, with its reason.

`cadence spec reseal` and `spec green` are the lead's gestures: refused in a session where `CADENCE_ORCHESTRATED` is set, and while
a local task of the lead holds the repository (`cadence local start`).

## Sealed by the session that codes (L990)

`cadence verify --gate` refuses, before playing anything (red, code 1, verdict noted: the push is refused), a commit
not yet pushed that:

- changes an acceptation (beyond `vert`) **and the code** of the lot: anything but acceptation files, the listed tests,
  the sheets folder (`spec.dir`), test tooling (`test/`, `tests/`, `__tests__/`, `e2e/`, `fixtures/`, `*.test.*`,
  `*.spec.*`, a test runner's config at any depth: `vitest.config.*`, `playwright.config.*`, `jest.config.*`,
  `cypress.config.*`, `*.acceptation.config.*`, L990/t1), cadence's tracking files (`.cadence/` at the root of the
  repository only: plan, contracts, a draft removed; L1392) and Markdown. The acceptance goes alone, red, before the code,
  written by another session from the sheet: rewrite the unpushed commits to take the code out;
- **seals by hand**: a fingerprint written when the file is created or while it is red (only `spec green` seals), or a
  fingerprint changed without a new `resceaux` entry (`test`, `avant`, `apres`, non-empty `raison`). Rewrite the
  faulty commit, still unpushed (`git rebase -i <sha>^`, mark it `edit`), so the acceptance keeps its parent's
  `empreintes` and `resceaux` (L990/t2): one more commit that puts the fingerprint back changes it in turn, is refused
  too, and leaves the faulty commit in the push. A test that contradicts the sheet is fixed, then resealed by the lead:
  `cadence spec reseal <lot> <test> --reason "…"`.

Lived on 01-12 (ol-companion L122: test sealed together with the code, then resealed after a change). Commits already
pushed are not read again.
