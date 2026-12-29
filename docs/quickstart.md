[← cadence](../README.md)

# Start in 10 minutes: one lead, several projects

You keep a folder with a few small projects. A **lead** session looks at all of them, you choose what to
do, and `cadence run` does each lot in one Opus session. This page takes you from nothing to the first lot.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="quickstart-dark.svg">
  <img alt="A parent folder holds the projects alpha and beta; the lead session reads their tour and you choose; cadence run does each lot in one session; you review and deliver" src="quickstart-light.svg">
</picture>

The commands below were played on a clean Windows 11 machine with WSL (Ubuntu 24.04, L357): about 40 seconds of commands,
29 of them for Node and Claude Code. The rest of the ten minutes is reading and typing.

## Before you start

You need four things; the page says how to check each.

- **Node 22.18 or later** (`node --version`). If you have none: [nvm](https://github.com/nvm-sh/nvm), or the NodeSource
  package of your distribution (`setup_22.x`). Node 20 is not enough.
- **git, with an identity.** Without one, the first `git commit` stops with `empty ident name`:

  ```sh
  git config --global user.name "Your Name"
  git config --global user.email "you@example.com"
  ```

- **Claude Code, installed and logged in.** `claude auth status` must print `"loggedIn": true`. `cadence run`
  opens a `claude -p` session; when Claude Code is not logged in, the session cannot start (« claude n'est pas connecté :
  lancer `claude` puis /login »).
  Install it from [claude.com/claude-code](https://claude.com/claude-code), then run `claude` once and log in.
- **A test command** for each project (`npm test`, `pytest`, `go test ./...`). `cadence run` plays it after the session's work.

## Install

```sh
npm install -g @sylad/cadence
cadence --version
```

This follows `latest`, up to one version a day. To upgrade once a week, install `@sylad/cadence@stable` instead ([release channels](canaux.md)).

If npm answers `EACCES: permission denied, mkdir '/usr/lib/node_modules/@sylad'`, your Node belongs to the system.
Give npm a folder of your own, then install again:

```sh
npm config set prefix ~/.npm-global
export PATH="$HOME/.npm-global/bin:$PATH"     # add this line to ~/.bashrc or ~/.zshrc too
npm install -g @sylad/cadence
```

The skills and agents come as a Claude Code plugin:

```sh
claude plugin marketplace add Sylad/cadence
claude plugin install cadence@cadence
```

## The parent folder

The lead works from a folder that holds the projects as sub-folders. The folder itself is not a repository.
Each project is one: give it a plan with `raf init`, a first lot, and the test command, in one commit.
Run the block once per project (here `alpha`, then `beta`):

```sh
mkdir alpha && cd alpha
git init -b main
raf init
raf add "Create hello.txt containing hello" --estimate 0.25
cat > cadence.yaml <<'EOF'
porte:
  test: test -f hello.txt        # passes once the first lot has created hello.txt
EOF
git add -A && git commit -m "chore: init raf"
cd ..
```

What it does: `raf init` writes the plan (`.cadence/raf.yaml`), a commit hook and a `.gitignore` line. The commit
that adds them cites no lot and is no gap: like any commit that touches only the plan files, it is left out of `raf check`
and of the tour's drift column (what `raf init` writes counts as plan files, `cadence.yaml` created in the same commit
with its `porte.test` line included; a code file in it would make it a `commit sans lot` again). `cadence.yaml` is the project's settings file; its single
`porte.test` line is the minimum the gate needs, and without it the tour warns `porte de tests absente`.
Until the project has a README and a `docs.sync` key, the tour also prints a `doc · alpha : …` line with the command that lays them down
([`cadence init`](gardes.md#cadence-init), which adds its other settings too).
The folder is empty, so the gate here is `test -f hello.txt`, which the toy lot satisfies. On a project that already exists,
put its own test command there (`npm test`, `pytest`, `go test ./...`): `npm test` in a folder without `package.json` fails.
The reference for every other key is [config](config.md#the-gate-key-porte-formerly-orchestrate), [the gate](porte.md) and [deliver](deliver.md).

Then, from the parent folder:

```sh
cadence lead tour
```

It prints one line per project: lots in progress, drift, next lot, repository state. Expect `alpha · en cours rien ·
dérive aucune · … · prochain L1 Create hello.txt containing hello · dépôt propre`, and the same for `beta`. This is the table the lead reads.

## Start the lead

Open Claude Code in the parent folder and call the skill:

```sh
claude
```

then type `/cadence:lead` (or say « pilot all projects »). The lead runs the tour, reports in a table, proposes three
lots and **waits for your priority**: nothing starts before you answer. [The lead workflow](lead.md) draws every step.

## The first lot

When you pick `alpha:L1`, the lead runs it with `cadence run`. You can do it yourself, from the project:

```sh
cd alpha && raf start L1 && cadence run "what L1 must do, in your words" --lot L1 --fond
```

If another run already holds the branch, `raf start` is queued and applied when that run ends; meanwhile the tour and `raf now` still show the lot in progress, and its `uses:` resources stay held (same for the `--lot` of any live run). One Opus session does the lot in a worktree next to the project (`../.cadence-run/`), then the gate of `cadence.yaml` runs once and the work lands on your branch by fast-forward; nothing is pushed. `cadence run --liste` shows where it is; a question stops it until `cadence run --reponse <id> "…"`. When the run has references (a `--piece`, a word of `references.run` in the lot's title or notes, or in the request without `--lot`), the session reads them in full before writing ([cadence run](v2/2026-11-09-cadence-run.md)).

## After the run

A run neither pushes nor delivers. You read the result, answer the questions it brings back, then
`/cadence:deliver` ships one project at a time ([deliver](deliver.md)). The gate it plays: [porte](porte.md). The waves of
`cadence orchestrate` were removed in 3.0.0; `cadence migrate` renames an old `orchestrate:` key to `porte:`.

## If it stops

| You see | Cause | Do |
|---|---|---|
| `npm: command not found` | no Node | install Node 22.18+ (above) |
| `EACCES: permission denied, mkdir '/usr/lib/node_modules/@sylad'` | system-owned Node | `npm config set prefix ~/.npm-global` (above) |
| `fatal: empty ident name … not allowed` | no git identity | the two `git config --global` lines (above) |
| « claude n'est pas connecté : lancer `claude` puis /login » | Claude Code not logged in | `claude`, log in, then `claude auth status` |
| `porte de tests absente` | no `porte.test` | the `cadence.yaml` line of the project block |
| `doc · alpha : ni README ni clé docs.sync` | no README, no `docs.sync` key | the command of the line, then fill in the README and commit |
| `alpha:L1 … introuvable` | launched from inside `alpha` | use `.:L1` |

A problem that is not here: [open an issue](https://github.com/Sylad/cadence/issues/new/choose) with `cadence --version` and the command you ran.

## Not played

The lead skill and a run played to the end (review, `raf done`, delivery) were not played on that machine, which was not logged
in to Claude Code; the tour, the dry run and the dry delivery were. Other systems (macOS, native Linux, PowerShell without WSL) were not played either.
