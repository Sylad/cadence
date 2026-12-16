# Structured exchanges between AI sessions (L1195)

Four exchanges between AI sessions have a fixed, versioned shape. The program checks each shape; it does not judge the work.
Nothing here depends on one folder: the module is `scripts/echanges-ia.mjs`, shipped with the package.

## 1. The brief of `cadence run --brief <file>` (`cadence.brief/1`)

A YAML or JSON file with fixed fields; an unknown field is refused.

```yaml
schema: cadence.brief/1        # optional
but: Add the --dry flag to cadence x   # the goal, one or more lines
criteres:                      # acceptance criteria, numbered C1…Cn in this order
  - cadence x --dry prints the plan and writes nothing
  - the help of cadence x cites --dry
fichiers: [src/x.ts]           # optional
hors_perimetre: [the plan file]  # optional: out of scope
pieces: [docs/x.md]            # optional: joined to the run as --piece (path from the repository root)
```

`cadence run --brief brief.yaml [--lot L12] [--fond] …` reads the file once, at launch, before `--fond` detaches: the detached run
gets the rendered text, not the path, so rewriting the file afterwards changes nothing. The brief gives the whole request: extra words,
a second `--brief` or `--reponse` are refused. An invalid brief is refused with one `✗` line per gap and nothing is launched (code 2).
List items are one line each: a line break could forge a criterion `- C9 : …`.

The request starts with `Brief (cadence.brief/1)`, then `But :`, `Critères d'acceptation :` (`- C1 : …`), files, out of scope, pieces,
and the instruction for the JSON report below, naming C1…Cn.

## 2. The final report (`cadence.rapport/1`)

In the message that starts with the end marker, after what was verified and what was not, a fenced `json` block:

```json
{"schema": "cadence.rapport/1",
 "criteres": [{"id": "C1", "tenu": true, "preuve": {"commande": "npx vitest run test/x.test.ts", "sortie": "3 passed"}}],
 "tests_joues": [{"commande": "npx vitest run", "sortie": "412 passed"}],
 "non_verifie": ["the deployed effect"], "hors_lot": ["a slow test seen in y.ts"]}
```

`tenu: true` needs a proof: a command another session can replay, and its output. Each criterion of the brief appears once, by its exact id.
The last block of this schema counts (a block quoted earlier does not replace the answer). The end line of the run and `--liste` add, after
the origin of the report: `rapport JSON : 2/3 critères tenus (non tenus : C3)`, `rapport JSON absent (…)`, or `rapport JSON à reprendre : C2 absent ; …`.
A request that is not a brief and a report without a block add nothing.

## 3. The review (`cadence.revue/1`)

The disposable review of the engine ([docs/moteur.md](moteur.md)) asks the `code-reviewer` agent for a block just before its `VERDICT:` line:

```json
{"schema": "cadence.revue/1", "verdict": "non conforme",
 "defauts": [{"id": "D1", "ou": "src/x.ts:42", "introduit_par_le_lot": true, "usage_normal": true,
   "scenario": "cadence x --dry on an empty plan", "preuve": "node bin/cadence.js x --dry", "sortie": "TypeError: …", "classe": "majeur"}]}
```

A defect is **major only with all three**: introduced by the lot, in normal use, proven by a replayable command and its output. A `majeur`
without them is downgraded to minor, and the review file says why. The program then writes the verdict the JSON imposes, when the last
`VERDICT:` line is of another kind: a major defect makes the review non-compliant; an unreadable defect, or a JSON verdict `indécis`, makes
it undecided. Without a block, the `VERDICT:` line decides, as before.

## 4. The correction pass

The correction launched by the engine joins the review file as a piece (`--piece {revue}`). For each piece holding a `cadence.revue/1` block,
the brief of the run carries its major defects **as written** (the JSON objects unchanged), with the review's commit, read once at launch;
the run's report gives one `criteres` entry per defect id (`tenu` = fixed).

The review of the correction (2nd pass, closed scope) is asked to check each id of the previous major defects in `suivi`:

```json
"suivi": [{"id": "D1", "corrige": true, "preuve": "node bin/cadence.js x --dry", "sortie": "plan: 0 lots"}]
```

An id not fixed makes it non-compliant; an id without `suivi`, given twice, or fixed without proof makes it undecided; so does a
review without a block when the previous one had JSON major defects. A new defect takes an id the previous review did not use.
