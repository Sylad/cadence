# cadence-hud

A band above the Claude Code prompt (terminal and desktop app), refreshed every 5 s: context, quota windows, cost, subagents,
background commands, the live `cadence run` runs and the free slots: work in progress only (no `cadence orchestrate` wave since L855).
Short card; the single description of the band, with every cell, is [docs/cadence-hud.md](../../docs/cadence-hud.md), which makes the reference (fait foi).

## Install

```
/plugin marketplace add Sylad/cadence
/plugin install cadence-hud@cadence
```

The band works without the `cadence` CLI. With `@sylad/cadence` on the PATH, `cadence lead tour` feeds the lots panel; it runs only while
the panel is open.

## Segments

- `ctx` — context of the session; `5h`, `7j` — quota windows and time to their reset; `$1.23` — cost of the session;
  `fable 410k sonnet 85k` — consumption per model;
- `⚙ 2 agents` — subagents of this session that work; `2 cmd` — background commands of this session;
- one line per live `cadence run`; one line per other machine naming its delegated runs (`▶ sur dark-blue : cadence:L997`, L1120); free slots on the cap applied (`cadence lead plafond`) and the sessions of the lead;
- `✓ rien ne tourne : tu peux fermer` or `▶ tourne encore : …` (what lives), then, grey and indented, what no longer runs (finished runs, forgotten holds);
- `⏸ cadence tenu par la publication 2.0.21 (depuis 15:19, porte a1b2c3d) · bloqué : …` — a repository held by a publication or the bench (L956);
- the bench run in progress; the last bench verdict, left out while the lots panel (which shows the bench history) is open.
  The progress bar of each project is never in the band: it is in the lots panel, beside each project of the project order.

## Commands

`/hud` hides or shows the band; `/hud cmd` lists the background commands counted;
`/hud lots` opens the lots panel (`/hud lots <project>` folds a project in it).
`/hud machines` opens the machines panel: the `cadence run`s of this machine and of those declared under `hud.machines` in `cadence.yaml`. The band reads them too, every 60 s, to answer « can I close? » (L1120).
`/hud panneau` opens the cadence panel: what waits for you, the chain of each live lot over its 6 steps, the bench, the background, today's deliveries.

## Work on it

`claude plugin validate <folder>` · `claude plugin test <folder>` · `tsc -p <folder>` once Claude Code has loaded the plugin.
To load it from elsewhere: `claude --plugin-dir <folder>` or `CLAUDE_CODE_PLUGIN_DIRS=<folder>`.
