# What we measured orchestrating coding agents

*A case study with numbers, December 2026. cadence is a small open-source tool that hands each request to Claude Code
and keeps the plan in the repository. For two months we compared it, on a bench, with plain Claude Code given the same
request. Most of what we built did not survive the comparison. This page says what we measured, how, and where the
numbers are weak.*

## The short version

| Finding | Numbers |
|---|---|
| A multi-agent pipeline (v1) lost to one Claude session on every request | 3.8 × slower, 4.5 × more tokens, Claude alone preferred 8 times out of 8 by a blind judge |
| A systematic review by a subagent before every commit cost time and bought nothing we could see | the arm without it was about 1.4 × faster and was preferred: removed |
| A hook that refuses writes until the references are read is the one mechanism that won | references read in full 2/2 with the hook, 0/2 without; an instruction alone: 0/2 |
| Claude Code's experimental Code Mode found the same defects for more | +26 % cost, +58 % tokens, +23 % time, 7/7 defects in both arms |
| Two identical arms often look different | in 4 pairs out of 10, one identical arm took more than 1.5 × the other |
| Red gates rarely catch a real defect | 9 of 54 gate failures (17 %) were a real defect; 41 % were tests sensitive to machine load |
| What survives today: one Opus session per request, a gate once | on requests without references it *is* plain Claude Code; with references, 2.7 × slower on that step, for outputs that are better on some runs and worse on others |

The lesson we would give anyone building an agent pipeline: **put plain Claude Code in the same bench as a control arm
from day one**, and measure the noise between two copies of that control before you believe any gap.

## 1. The setup

cadence keeps a plan (`raf.yaml`) of "lots" next to the code. Each commit cites its lot. A "lead" session picks the lots
of several projects and launches the work. All of it is plain files and a CLI; the agents are Claude Code sessions.

**v1 (until early November 2026)** split each lot into waves of agents: spec sheet, mock-up, sealed acceptance tests, implementation
by Sonnet sessions, code review, UX review, and gates between the steps. It grew fast: the source went from 6,400 to
39,300 lines in a month, and the main command had 27 options.

**v2 (November 2026)** is `cadence run`: one Opus session per request, in its own git worktree, from start to commit.
The gate (build and tests) runs once at the end, then the branch is fast-forwarded. A request that cites reference
documents (a norm, a mock-up) gets a "full" brief and a reading hook; any other request gets the brief of the control
arm, word for word.

## 2. The protocol

- **Arms.** Arm **A** is the control: `claude -p` with Opus and a short brief ("do the change with its tests, commit").
  The candidate arm is the version of cadence under test. Both start from the same commit, in fresh clones.
- **Short benches.** Real past requests from hobby web apps (Angular and Node), with the attachments the developer
  gave at the time (a screenshot, for example).
- **Sequences.** A series of real successive requests on one project, each arm keeping its own code from one request to
  the next. This shows what a single request hides: reading the references, not breaking earlier work.
- **Measures.**
  - Wall time, tokens and cost, from the JSON result of `claude -p`.
  - Hidden tests: the tests the developer actually wrote, applied after the arm finished.
  - Mutation score: mutants drawn from each arm's own patch, killed or not by the tests the arm left.
  - Expected outputs: a list of what the user should see, checked by a judge on the running app.
  - Blind review: a judge model sees both diffs without the arm names, in permuted order.
  - Leaks: any read outside the clone (a real repository on the same machine) turns the bench red.
- **Noise.** Several "A against A" runs, to know how far two identical arms drift apart.
- **Session analysis.** For time questions, we split each transcript into model time and tool time, per tool call.

The bench code is in the repository (`v2/src/bench/`, `v2/src/sequence/`) and described in
[docs/v2/banc.md](v2/banc.md) (French). The raw transcripts and the projects benched are not published.

## 3. v1 against Claude alone: 3.8 × slower, never preferred

Eight real requests, same starting commit, blind judges (7 November 2026):

| | A: Opus alone | v1: cadence 1.62 |
|---|---|---|
| Time | 52 min | 199 min (× 3.8) |
| Tokens | 1.27 M | 5.7 M (× 4.5) |
| Blind review | preferred 8/8 | 0/8 |
| Hidden tests passing | 301 | 304 |
| Mutants killed by the tests left | 79 % | 71 % |
| Human interventions | 0 | 12 |

We traced five causes:

1. **Checks against a frozen spec, not against the request.** Sheets, mock-ups and sealed tests were the reference.
   They had to be re-sealed 101 times in 30 days, and 13 lots were returned for a lock.
2. **Context split between successive sessions.** Each wave started a fresh Sonnet session that had to rebuild what the
   previous one knew.
3. **Stacked gates.** On a small fix: 4 gates, 24 minutes of gate for 4 minutes of work. The "end of lot" gate never
   caught a defect of its own.
4. **Mechanisms added without a measure.** Each looked reasonable alone.
5. **A human catching up with the machine.** 12 interventions for 8 requests.

v2 answers each cause: the raw request is the only reference, one session does the whole request, the gate runs once,
and a mechanism enters only with a bench report where it wins.

A lighter team of agents (7 November, 3 benches × 2 repetitions) was still 2.3 × slower than A
(4,802 s against 2,101 s), with 51 hidden tests passing against 52 and 3 serious defects against 2. The blind judge
preferred it on 2 benches out of 3, which shows how little a single preference weighs.

## 4. The systematic review: about 1.4 × slower, no measured gain

The first v2 arm still sent every change to a review subagent before the commit. On the first sequence runs
(8 November), the same arm without that review was **about 1.4 × faster** and was preferred to the arm with it, and
nothing in the bench showed what the review bought. We removed it from the arm the same day; the arm without it became
the base of every later version.

Review did not disappear: the lead can still order a code review and a UX review of a finished lot. They are not in
the loop of every change anymore. We now measure the precision of these reviewers (how many findings point to a
real defect); that measure is still running.

## 5. The reading hook: the one mechanism that won

When a request cites a reference (a norm, a mock-up, a spec), the full brief asks the session to read it in full before
writing code. A `PreToolUse` hook refuses any write to the repository until every cited file has been read entirely
through the `Read` tool.

| Arm | References read in full before the code |
|---|---|
| cadence, with the hook (sequence of 10 November) | 2/2 |
| A, same requests | 0/2 |
| Sequences of 9–10 November, 3 repetitions | 4/4 against 0/4 |
| "Instruction only": one agent per lot, told to read, no hook (10 November) | 0/2, and 1.69 × slower than A |
| Short test, 1 December, Opus, a 400-line reference | without the hook: 0 reads in 2 sessions (it `grep`s for the value); with it: 2/2 |

An instruction alone does not make Opus read a long document: it searches for the line it needs. On a real norm, the
answer taken from one line without its context is the defect. The hook costs one refusal and one read.

Two side effects we measured:

- **A reference can shrink the request.** On one sequence, the session that had read the norm kept the normed symbol
  as the default and put the requested large letters behind an option: 5 times out of 7, against 3 out of 7 for A. We
  added one line to the brief: the request fixes what is seen by default, the references say how to do it well.
- **Double reading.** Opus often starts with `cat file`, then the hook makes it read again with `Read`. Input tokens went
  from about 0.2 M to 0.45 M on the short test. The hook now counts a plain `cat` of the whole file as a read.

## 6. Claude Code's Code Mode: same defects, higher cost

Code Mode (`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`) lets the model write code that calls the tools. We tried it on a UX
review of a test page with 7 known defects (Opus, Playwright MCP, 2 runs per arm, 25 November):

| Arm | Known defects found | Mean cost | Mean tokens | Mean time |
|---|---|---|---|---|
| A, plain | 14/14 | $0.63 | 337,990 | 104 s |
| Code Mode | 14/14 | $0.80 (+26 %) | 535,560 (+58 %) | 127 s (+23 %) |
| Our own "script mode" (a CLI that pre-measures the page) | 14/14 | $0.65 (+3 %) | 579,255 (+71 %) | 237 s (× 2.3) |

Plain Opus already batched its browser work into 2 or 3 Playwright scripts (9 tool calls). Code Mode added calls (16
and 18): more screenshots read again, a report written then edited. Both mechanisms were dropped, and our script mode
was deleted from the repository. Total cost of this bench: $4.22.

A practical note: at the time, Code Mode did not start under `claude -p` in version 2.1.325, and said nothing about it.
It started in 2.1.332, only when the variable came through `--settings`.

## 7. Noise: two identical arms are not equal

On one short bench, a request admits two fixes: a minimal one (about 300 s) and a full one that also repairs past data
(about 600 s). Each session draws one. With **two identical arms**:

- one took more than 1.5 × the other in 4 pairs out of 10;
- drawing at random from the measured times, the "1.5 ×" rule fails in 24 % of single runs, 17 % with the median of 3
  repetitions, 12 % with 5. The distribution has two peaks, and a median does not smooth it.

Our own bench fooled us twice. A bug made the candidate run the control brief on the short benches, and for several
days we read gaps of up to 2.1 × between two identical arms. On a later sequence, 76 % of a red gap came from steps where both arms had the same
brief. Since then, a bench gap counts only above the noise measured on that bench, and only on steps where the briefs
differ.

## 8. Where the time goes in daily use

From 575 run records on six projects (10 to 25 November):

- A run takes 11 to 26 minutes at the median, $2.1 to $4.8 at API prices.
- **Red gates rarely find a defect.** Of 54 fixes after a red gate, 9 (17 %) caught a real defect. 22 (41 %) were tests
  sensitive to the load of the machine, 11 (20 %) an incomplete gate environment.
- **Waiting costs more than CI.** CI and deployment take 1 to 4 minutes; the wait between the end of a run and its
  delivery is 8 to 35 minutes at the median.
- **Escalation to a bigger model is expensive.** 21 runs escalated after repeated red gates made 26 % of the spending
  for 8 % of the runs. A cost cap per lot now stops the escalation.

## 9. Where v2 stands

- **Without references**, `cadence run` sends the control brief word for word. On the benches of the 2.0.0 release, the
  cumulated time was 2,871 s against 2,878 s (× 1.00).
- **With references** (full mode), the first step of the latest sequence took 495 s against 183 s (2.7 ×). The extra
  time goes to reading and to running the app to check the screen.
- **Expected outputs are mixed.** On 25 November, A reached 5 of 8 and cadence 3 of 8 (the case of section 5, where the
  reference shrank the request). After the brief line, the 3.0.0 release file reports 5 of 8 for cadence against 3, and
  a judge preference for cadence. Two repetitions do not settle it.
- **Tests left behind.** On three judged runs, cadence killed 90 % / 88 % / 65 % of the mutants against 85 % / 83 % /
  79 % for A. The weak run had test data that could not tell the two sides of a rule apart. We added that point to the
  brief, to be checked on benches that did not serve the diagnosis.

Our own monthly review of the tool (29 November) concluded: **simplify**. 53 % of the November lots had gone into the
tool itself, and the 132 open lots were cut to 68. This page is part of that: it records what to stop building.

## 10. Limits

- **Small samples.** Most comparisons rest on 1 to 3 repetitions and 3 to 8 requests. The noise of section 7 is larger
  than several of the gaps reported here.
- **One developer, a few projects.** The requests come from one person's hobby apps (web front ends and Node services).
  Nothing here is measured on another team's code base.
- **The judge is a model.** It varied on the same evidence: one expected output was judged "yes" on one day and "no" on
  another, with the same proof. Where it mattered, we counted from the evidence, not from the verdict.
- **The bench was built by the author of the tool.** The control arm guards against wishful reading, not against a
  bench that misses what the tool is bad at.
- **Claude Code moves.** Results are tied to Opus 5.5 and Claude Code 2.1.3xx. A feature that loses today may win later.
- **Costs are at API prices,** from `claude -p`, not a subscription bill.
- **Raw data stays private.** The transcripts and the benched projects are not published. The detailed studies
  (French) are in the repository under `docs/etudes/`, `docs/mesures/` and `docs/v2/`.

## Sources in the repository

- v1 against Claude alone and the five causes: [docs/v2/2026-11-07-cadence-2-design.md](v2/2026-11-07-cadence-2-design.md)
- Light team and A-against-A runs: [docs/v2/mesures/](v2/mesures/)
- The arm without systematic review, about 1.4 × faster: [docs/v2/2026-11-09-cadence-run.md](v2/2026-11-09-cadence-run.md#mesures-qui-le-fondent)
- Release file of 2.0.0 (control brief, reading hook): [docs/v2/publications/2.0.0.md](v2/publications/2.0.0.md)
- Reading hook, short test: [docs/mesures/relecture-hook-lecture-2026-12-01.md](mesures/relecture-hook-lecture-2026-12-01.md)
- Reference shrinking the request: [docs/etudes/banc-b68-2026-11-25.md](etudes/banc-b68-2026-11-25.md)
- Code Mode: [docs/etudes/2026-11-25-code-mode-banc-court.md](etudes/2026-11-25-code-mode-banc-court.md)
- Noise of identical arms: [docs/etudes/banc3-lenteur.md](etudes/banc3-lenteur.md)
- Daily runs, gates and waits: [docs/etudes/2026-11-25-temps-lot-prod-et-tests.md](etudes/2026-11-25-temps-lot-prod-et-tests.md)
- Time per step and mutants: [docs/etudes/banc-L945-2026-11-29.md](etudes/banc-L945-2026-11-29.md)
- Latest release file: [docs/v2/publications/3.0.0.md](v2/publications/3.0.0.md)

Questions, or a result that contradicts these? [Open an issue](https://github.com/Sylad/cadence/issues/new/choose).
